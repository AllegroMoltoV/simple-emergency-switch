#include <obs.hpp>
#include <obs-module.h>
#include <obs-frontend-api.h>
#include <curl/curl.h>
#include <QAction>
#include <QApplication>
#include <QCheckBox>
#include <QComboBox>
#include <QDateTime>
#include <QDialog>
#include <QElapsedTimer>
#include <QFormLayout>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLabel>
#include <QPointer>
#include <QPushButton>
#include <QRandomGenerator>
#include <QRegularExpression>
#include <QSet>
#include <QThread>
#include <QTimer>
#include <QVBoxLayout>
#include <algorithm>
#include <memory>
#include <cstring>
#include <vector>

OBS_DECLARE_MODULE()
OBS_MODULE_USE_DEFAULT_LOCALE("simple-emergency-switch", "en-US")

namespace {
constexpr char title[] = "Simple Emergency Switch";
constexpr char key[] = "simple-emergency-switch";
#ifdef SES_LOCAL
constexpr char endpoint[] = "ws://127.0.0.1:8787/ws";
#elif !defined(SES_REMOTE_TEST)
constexpr char endpoint[] = "wss://eew.a11v.dev/ws";
#endif

QString label(const char *id) { return QString::fromUtf8(obs_module_text(id)); }
qint64 now() { return QDateTime::currentMSecsSinceEpoch(); }

struct Sources {
    obs_frontend_source_list list{};
    ~Sources() { obs_frontend_source_list_free(&list); }
};

// OBS 33 clears the libobs flags before the frontend has restored its
// transition override. Queue behind OBSBasic's own transition_stop handler.
struct TransitionWatch : QObject {
    obs_source_t *source;
    unsigned pending{};
    OBSSignal started, stopped;

    explicit TransitionWatch(obs_source_t *tr) : source(tr)
    {
        auto *handler = obs_source_get_signal_handler(tr);
        started.Connect(handler, "transition_start", [](void *data, calldata_t *) {
            auto *self = static_cast<TransitionWatch *>(data);
            QMetaObject::invokeMethod(self, [self] { ++self->pending; }, Qt::QueuedConnection);
        }, this);
        stopped.Connect(handler, "transition_stop", [](void *data, calldata_t *) {
            auto *self = static_cast<TransitionWatch *>(data);
            QMetaObject::invokeMethod(self, [self] {
                if (self->pending) --self->pending;
            }, Qt::QueuedConnection);
        }, this);
    }
};

bool programMatches(obs_source_t *tr, const QString &target)
{
    OBSSourceAutoRelease source = obs_frontend_get_current_scene();
    if (!source || QString::fromUtf8(obs_source_get_uuid(source)) != target) return false;
    OBSSourceAutoRelease output = obs_transition_get_active_source(tr);
    if (!output) return false;
    // Studio mode can render a private scene copy with a different UUID.
    return output.Get() == source.Get() ||
           (obs_obj_is_private(output) && obs_scene_from_source(output) && obs_source_get_name(output) &&
            std::strcmp(obs_source_get_name(output), obs_source_get_name(source)) == 0);
}

void cut(obs_source_t *scene)
{
    Sources transitions;
    obs_frontend_get_transitions(&transitions.list);
    for (size_t i = 0; i < transitions.list.sources.num; ++i) {
        auto *tr = transitions.list.sources.array[i];
        if (std::strcmp(obs_source_get_id(tr), "cut_transition") != 0)
            continue;
        // OBS 33 resolves the scene override synchronously on the UI thread.
        OBSDataAutoRelease settings = obs_source_get_private_settings(scene);
        const bool hadValue = obs_data_has_user_value(settings, "transition");
        const std::string saved = obs_data_get_string(settings, "transition");
        obs_data_set_string(settings, "transition", obs_source_get_name(tr));
        obs_frontend_set_current_scene(scene);
        if (hadValue)
            obs_data_set_string(settings, "transition", saved.c_str());
        else
            obs_data_unset_user_value(settings, "transition");
        return;
    }
    obs_frontend_set_current_scene(scene);
}

qint64 timestamp(const QJsonValue &field)
{
    auto raw = field.toString();
    auto date = QDateTime::fromString(raw, Qt::ISODateWithMs);
    if (!date.isValid() || date.toUTC().toString(Qt::ISODateWithMs) != raw)
        return -1;
    return date.toMSecsSinceEpoch();
}

struct Controller : QObject {
    QPointer<QDialog> dialog;
    QPointer<QDialog> notice;
    QCheckBox *enable{};
    QComboBox *scenes{};
    QPushButton *test{};
    QLabel *connection{}, *monitor{}, *failure{};
    bool enabled{}, streaming{}, connected{}, ready{}, changing{};
    QString target;
    QSet<QString> seen;
    QThread *worker{};
    unsigned generation{}, attempt{}, request{};
    QTimer retry;
    std::vector<std::unique_ptr<TransitionWatch>> watches;

    void watchTransitions()
    {
        Sources transitions;
        obs_frontend_get_transitions(&transitions.list);
        decltype(watches) next;
        for (size_t i = 0; i < transitions.list.sources.num; ++i) {
            auto *tr = transitions.list.sources.array[i];
            auto it = std::find_if(watches.begin(), watches.end(),
                                   [tr](const auto &w) { return w && w->source == tr; });
            next.emplace_back(it == watches.end() ? std::make_unique<TransitionWatch>(tr) : std::move(*it));
        }
        watches.swap(next);
    }

    Controller()
    {
        retry.setSingleShot(true);
        connect(&retry, &QTimer::timeout, this, &Controller::refresh);
    }

    ~Controller() override
    {
        stop();
        if (worker) {
            worker->wait();
            delete worker;
        }
        delete dialog.data();
        delete notice.data();
    }

    void notify(qint64 issued, bool already)
    {
        OBSSourceAutoRelease scene = obs_frontend_get_current_scene();
        if (!scene) return;
        delete notice.data();
        notice = new QDialog(static_cast<QWidget *>(obs_frontend_get_main_window()));
        notice->setWindowTitle(title);
        notice->setAttribute(Qt::WA_ShowWithoutActivating);
        auto *layout = new QVBoxLayout(notice);
        layout->setSpacing(12);
        auto line = [layout](const QString &text) {
            auto *item = new QLabel;
            item->setTextFormat(Qt::PlainText);
            item->setWordWrap(true);
            item->setMinimumWidth(380);
            item->setText(text);
            layout->addWidget(item);
            return item;
        };
#if defined(SES_LOCAL) || defined(SES_REMOTE_TEST)
        auto *heading = line(label("MockWarning"));
#else
        auto *heading = line(label("Warning"));
#endif
        auto font = heading->font();
        font.setBold(true);
        heading->setFont(font);
        line(label(already ? "Already" : "Switched").arg(QString::fromUtf8(obs_source_get_name(scene))));
        line(label("Issued").arg(QDateTime::fromMSecsSinceEpoch(issued, Qt::UTC)
                                     .addSecs(9 * 3600).toString("yyyy/MM/dd HH:mm:ss")));
        auto link = [layout](const QString &html) {
            auto *item = new QLabel(html);
            item->setTextFormat(Qt::RichText);
            item->setTextInteractionFlags(Qt::LinksAccessibleByMouse | Qt::LinksAccessibleByKeyboard);
            item->setOpenExternalLinks(true);
            layout->addWidget(item);
        };
        link(label("Provider").toHtmlEscaped() + " <a href=\"https://www.wolfx.jp/\">Wolfx</a>");
        link("<a href=\"https://www.data.jma.go.jp/eew/data/nc/pub_hist/\">" +
             label("History").toHtmlEscaped() + "</a>");
        auto *close = new QPushButton(label("Close"));
        connect(close, &QPushButton::clicked, notice.data(), &QDialog::close);
        layout->addWidget(close, 0, Qt::AlignRight);
        notice->show();
        QApplication::beep();
    }

    void open()
    {
        if (!dialog) {
            dialog = new QDialog(static_cast<QWidget *>(obs_frontend_get_main_window()));
            dialog->setWindowTitle(title);
            auto *layout = new QFormLayout(dialog);
            enable = new QCheckBox(label("Enable"));
            scenes = new QComboBox;
            test = new QPushButton(label("Test"));
            connection = new QLabel;
            monitor = new QLabel;
            failure = new QLabel;
            layout->addRow(enable);
            layout->addRow(label("Target"), scenes);
            layout->addRow(test);
            layout->addRow(label("Connection"), connection);
            layout->addRow(label("Monitoring"), monitor);
            layout->addRow(failure);
            failure->hide();
            for (auto id : {"Note", "Limit"}) {
                auto *note = new QLabel(label(id));
                note->setWordWrap(true);
                note->setMinimumWidth(360);
                layout->addRow(note);
            }
            connect(enable, &QCheckBox::toggled, this, [this](bool on) {
                enabled = on;
                refresh();
                obs_frontend_save();
            });
            connect(scenes, &QComboBox::activated, this, [this](int) {
                target = scenes->currentData().toString();
                stop();
                refresh();
                obs_frontend_save();
            });
            connect(test, &QPushButton::clicked, this, [this] { begin({}, now()); });
        }
        refresh();
        dialog->show();
        dialog->raise();
        dialog->activateWindow();
    }

    void display()
    {
        if (!dialog) return;
        connection->setText(label(connected ? "Connected" : worker && !worker->isInterruptionRequested() ? "Connecting" : "Offline"));
        monitor->setText(label(!streaming || !enabled ? "Stopped" : ready ? "Ready" : "Unavailable"));
    }

    void stop()
    {
        ++generation;
        ++request;
        retry.stop();
        connected = ready = false;
        if (worker) worker->requestInterruption();
        display();
    }

    void refresh()
    {
        bool found = false;
        Sources all;
        if (!changing) obs_frontend_get_scenes(&all.list);
        if (dialog) {
            QSignalBlocker block(enable);
            enable->setChecked(enabled);
            scenes->clear();
            scenes->addItem(label("Choose"), QString{});
        }
        for (size_t i = 0; i < all.list.sources.num; ++i) {
            auto *s = all.list.sources.array[i];
            const QString uuid = QString::fromUtf8(obs_source_get_uuid(s));
            found |= target == uuid;
            if (dialog) scenes->addItem(QString::fromUtf8(obs_source_get_name(s)), uuid);
        }
        if (dialog) {
            scenes->setCurrentIndex(found ? scenes->findData(target) : 0);
            test->setEnabled(found);
        }
        if (!enabled || !streaming || !found) {
            stop();
            return;
        }
        if (worker || retry.isActive()) {
            display();
            return;
        }
        unsigned run = ++generation;
        worker = QThread::create([this, run] { receive(run); });
        connect(worker, &QThread::finished, this, [this, run] {
            worker->deleteLater();
            worker = nullptr;
            connected = ready = false;
            display();
            if (run != generation) {
                refresh();
                return;
            }
            int ceiling = 1000 << std::min(attempt, 6u);
            ++attempt;
            retry.start(ceiling / 2 + QRandomGenerator::global()->bounded(ceiling / 2));
        });
        worker->start();
        display();
    }

    void receive(unsigned run)
    {
        auto *thread = QThread::currentThread();
        std::unique_ptr<CURL, decltype(&curl_easy_cleanup)> handle(curl_easy_init(), curl_easy_cleanup);
        CURL *c = handle.get();
        if (!c) return;
#ifdef SES_REMOTE_TEST
        auto sub = qgetenv("SES_TEST_SUBDOMAIN");
        auto token = qgetenv("SES_TEST_TOKEN");
        if (!QRegularExpression("^[a-z0-9-]{1,63}\\z").match(QString::fromLatin1(sub)).hasMatch() ||
            !QRegularExpression("^[a-f0-9]{64}\\z").match(QString::fromLatin1(token)).hasMatch()) return;
        const auto url = "wss://simple-emergency-switch-test." + sub + ".workers.dev/ws";
        const char *endpoint = url.constData();
        std::unique_ptr<curl_slist, decltype(&curl_slist_free_all)> headers(
            curl_slist_append(nullptr, ("Authorization: Bearer " + token).constData()), curl_slist_free_all);
        if (!headers) return;
        curl_easy_setopt(c, CURLOPT_HTTPHEADER, headers.get());
#endif
        curl_easy_setopt(c, CURLOPT_URL, endpoint);
        curl_easy_setopt(c, CURLOPT_CONNECT_ONLY, 2L);
        curl_easy_setopt(c, CURLOPT_TIMEOUT_MS, 5000L);
        curl_easy_setopt(c, CURLOPT_NOPROGRESS, 0L);
        curl_easy_setopt(c, CURLOPT_XFERINFOFUNCTION, +[](void *, curl_off_t, curl_off_t, curl_off_t, curl_off_t) -> int {
            return QThread::currentThread()->isInterruptionRequested();
        });
#ifdef SES_LOCAL
        curl_easy_setopt(c, CURLOPT_NOPROXY, "*");
#endif
        const auto result = curl_easy_perform(c);
#ifdef SES_REMOTE_TEST
        long status = 0;
        curl_easy_getinfo(c, CURLINFO_RESPONSE_CODE, &status);
        blog(LOG_INFO, "[SES test] upgrade=%ld curl=%d", status, int(result));
#endif
        if (result != CURLE_OK) return;
        QElapsedTimer heartbeat;
        heartbeat.start();
        QByteArray message;
        while (!thread->isInterruptionRequested() && heartbeat.elapsed() < 55000) {
            char data[1024];
            size_t n{};
            const curl_ws_frame *frame{};
            auto result = curl_ws_recv(c, data, sizeof data, &n, &frame);
            if (result == CURLE_AGAIN) {
                QThread::msleep(15);
                continue;
            }
            if (result != CURLE_OK || !frame || frame->flags != CURLWS_TEXT ||
                message.size() + qint64(n) + frame->bytesleft > 1024) return;
            message.append(data, qsizetype(n));
            if (frame->bytesleft) continue;
            auto t3 = now();
            auto obj = QJsonDocument::fromJson(message).object();
            message.clear();
            if (obj["version"].toDouble() != 1) return;
            if (obj["type"] == "status" && obj.size() == 3 && obj["ready"].isBool()) {
                heartbeat.restart();
                QMetaObject::invokeMethod(this, [this, run, ok = obj["ready"].toBool()] {
                    if (generation != run) return;
                    connected = true;
                    ready = ok;
                    attempt = 0;
                    display();
                });
            } else if (obj["type"] == "eew_warning" && obj.size() == 6) {
                auto id = obj["event_id"].toString();
                auto issued = timestamp(obj["issued_at"]);
                auto received = timestamp(obj["received_at"]);
                auto sent = timestamp(obj["sent_at"]);
                static const QRegularExpression digits("^[0-9]{14}\\z");
                if (!digits.match(id).hasMatch() || received < issued - 5000 ||
                    sent < received || sent > t3 + 5000 || issued < t3 - 30000 || issued > t3 + 5000)
                    continue;
                QMetaObject::invokeMethod(this, [this, run, id, issued, received, sent, t3] {
                    if (generation != run || !ready || seen.contains(id) || now() - issued > 30000) return;
                    seen.insert(id);
                    blog(LOG_INFO, "[SES] id=%s T0=%lld T1=%lld T2=%lld T3=%lld",
                         qPrintable(id), issued, received, sent, t3);
                    begin(id, issued);
                });
            } else return;
        }
    }

    void begin(QString id, qint64 issued)
    {
        if (dialog) failure->hide();
        step(++request, id, issued, false);
    }

    void step(unsigned token, QString id, qint64 issued, bool requested)
    {
        if (token != request) return;
        if (now() - issued > 30000) {
            if (dialog) {
                failure->setText(label("Failed"));
                failure->show();
            }
            blog(LOG_WARNING, "[SES] Program switch unconfirmed");
            return;
        }
        OBSSourceAutoRelease tr = obs_get_output_source(0);
        const bool pending = std::any_of(watches.begin(), watches.end(),
                                         [&](const auto &w) { return w->source == tr.Get() && w->pending; });
        if (tr && !pending && !obs_transition_is_active(tr)) {
            if (requested && programMatches(tr, target)) {
                blog(LOG_INFO, "[SES] id=%s T5=%lld", qPrintable(id), now());
                if (!id.isEmpty()) notify(issued, false);
                return;
            }
            if (!requested) {
                if (!id.isEmpty() && programMatches(tr, target)) {
                    blog(LOG_INFO, "[SES] id=%s already on target", qPrintable(id));
                    notify(issued, true);
                    return;
                }
                OBSSourceAutoRelease scene = obs_get_source_by_uuid(target.toUtf8().constData());
                if (!scene || !obs_scene_from_source(scene) || obs_source_removed(scene)) return;
                blog(LOG_INFO, "[SES] id=%s T4=%lld", qPrintable(id), now());
                cut(scene);
                requested = true;
            }
        }
        QTimer::singleShot(15, this, [this, token, id, issued, requested] { step(token, id, issued, requested); });
    }
};

Controller *app{};

void event(obs_frontend_event type, void *)
{
    switch (type) {
    case OBS_FRONTEND_EVENT_STREAMING_STARTED:
        app->streaming = true;
        break;
    case OBS_FRONTEND_EVENT_STREAMING_STOPPING:
    case OBS_FRONTEND_EVENT_STREAMING_STOPPED:
        app->streaming = false;
        break;
    case OBS_FRONTEND_EVENT_SCENE_COLLECTION_CHANGING:
        app->changing = true;
        app->watches.clear();
        app->stop();
        return;
    case OBS_FRONTEND_EVENT_SCENE_COLLECTION_CHANGED:
    case OBS_FRONTEND_EVENT_FINISHED_LOADING:
        app->changing = false;
        app->watchTransitions();
        app->streaming = obs_frontend_streaming_active();
        break;
    case OBS_FRONTEND_EVENT_TRANSITION_LIST_CHANGED:
        if (!app->changing) app->watchTransitions();
        return;
    case OBS_FRONTEND_EVENT_SCENE_LIST_CHANGED:
        if (app->changing) return;
        break;
    case OBS_FRONTEND_EVENT_EXIT:
        app->watches.clear();
        app->streaming = false;
        app->changing = true;
        app->stop();
        return;
    default: return;
    }
    app->refresh();
}

void save(obs_data_t *data, bool saving, void *)
{
    if (saving) {
        OBSDataAutoRelease config = obs_data_create();
        obs_data_set_bool(config, "enabled", app->enabled);
        obs_data_set_string(config, "target", app->target.toUtf8().constData());
        obs_data_set_obj(data, key, config);
    } else {
        app->stop();
        OBSDataAutoRelease config = obs_data_get_obj(data, key);
        app->enabled = config && obs_data_get_bool(config, "enabled");
        app->target = config ? QString::fromUtf8(obs_data_get_string(config, "target")) : QString{};
    }
}
}

bool obs_module_load()
{
    app = new Controller;
    auto *action = static_cast<QAction *>(obs_frontend_add_tools_menu_qaction(title));
    QObject::connect(action, &QAction::triggered, app, &Controller::open);
    obs_frontend_add_save_callback(save, nullptr);
    obs_frontend_add_event_callback(event, nullptr);
    return true;
}

void obs_module_unload()
{
    obs_frontend_remove_event_callback(event, nullptr);
    obs_frontend_remove_save_callback(save, nullptr);
    delete app;
    app = nullptr;
}
