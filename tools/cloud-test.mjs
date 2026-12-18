import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
const { WebSocket } = createRequire(new URL('../relay/package.json', import.meta.url))('ws');
const target = new URL(process.argv[2]);
if (!/^simple-emergency-switch-test\.[a-z0-9-]+\.workers\.dev$/.test(target.hostname)
    || target.protocol !== 'wss:' || target.pathname !== '/ws' || !process.env.TEST_TOKEN)
  throw Error('Expected test Worker and TEST_TOKEN');
const start = Date.now();
const report = (...data) => console.log(new Date().toISOString(), Date.now()-start, ...data);
const deadline = setTimeout(() => {report('timeout');process.exit(1)}, 30*60000);
let passed = false, delivered = false, offline = false, recovered = false, sessions = 0;
for (let tries=0;tries<12;tries++) {
  const socket = new WebSocket(target,{headers:{Authorization:'Bearer '+process.env.TEST_TOKEN},handshakeTimeout:10000});
  const serial = ++sessions;
  let connected = false;
  socket.on('open',()=>report('opened',serial));
  socket.on('message', raw=>{
    const frame=JSON.parse(raw);
    if (frame.type==='status') {
      report('ready',frame.ready);
      if (delivered && !frame.ready) offline=true;
      if (frame.ready) {
        connected=true;
        if (recovered && serial>recovered) {
          passed=true; report('reconnected after deployment'); clearTimeout(deadline); socket.close(); return;
        }
        if (offline && !recovered) { recovered=serial; report('upstream recovered; ready for redeploy'); }
      }
    } else if(frame.type==='eew_warning'){
      delivered=true;report('notification',frame.event_id,Date.now()-Date.parse(frame.received_at));
    }
  });
  socket.on('error',e=>report('error',e.message));
  await new Promise(resolve=>socket.once('close',code=>{report('closed',code);resolve()}));
  if(recovered && serial>recovered && connected) break;
  await sleep(3000);
}
clearTimeout(deadline);
if (!passed) process.exitCode=1;
