# OBS configures its own x86 helper targets even for the x64 frontend API.
set(sdk "${CMAKE_BINARY_DIR}/sdk")
set(src "${sdk}/obs-studio-33.0.3")
set(deps "${src}/.deps")
set(SES_ARCHIVES "" CACHE PATH "Optional read-only archive cache")

function(archive directory base name sha)
  set(path "${directory}/${name}")
  file(MAKE_DIRECTORY "${directory}")
  if(SES_ARCHIVES AND EXISTS "${SES_ARCHIVES}/${name}")
    file(COPY_FILE "${SES_ARCHIVES}/${name}" "${path}" ONLY_IF_DIFFERENT)
  endif()
  file(DOWNLOAD "${base}/${name}" "${path}" TLS_VERIFY ON EXPECTED_HASH SHA256=${sha})
endfunction()

if(NOT EXISTS "${sdk}/complete-33.0.3")
  archive("${sdk}" https://github.com/obsproject/obs-studio/archive/refs/tags
    33.0.3.zip 85a9d6d3dcdb6c972a445e8f0b3c03e1db9d914e9666c3a94bf0a15df4cadce7)
  file(ARCHIVE_EXTRACT INPUT "${sdk}/33.0.3.zip" DESTINATION "${sdk}")
  set(url https://github.com/obsproject/obs-deps/releases/download/2026-10-23)
  archive("${deps}" ${url} windows-deps-2026-10-23-x64.zip
    7508972a867a0ef68c26cd8bdba61fd999edd0a92fa9eb9585774de9bf51bfbe)
  archive("${deps}" ${url} windows-deps-2026-10-23-x86.zip
    bca7f4d6603028a7ac9cfa6a88aa3ff0e9402627593633e26cc0b3a5e5312a9b)
  archive("${deps}" ${url} windows-deps-qt6-2026-10-23-x64.zip
    78cd7a138464bb6edcdd3b85fcd63a5a7c69e369629963f3bc395bab74fb3f47)
  execute_process(COMMAND "${CMAKE_COMMAND}" -S "${src}" -B "${sdk}/build" -G "${CMAKE_GENERATOR}" -A x64
    -DOBS_CMAKE_VERSION=3.0.0 -DOBS_VERSION_OVERRIDE=33.0.3 -DENABLE_PLUGINS=OFF
    -DENABLE_FRONTEND=OFF -DENABLE_BROWSER=OFF -DENABLE_SCRIPTING=OFF COMMAND_ERROR_IS_FATAL ANY)
  execute_process(COMMAND "${CMAKE_COMMAND}" --build "${sdk}/build" --config Release
    --target obs-frontend-api --parallel COMMAND_ERROR_IS_FATAL ANY)
  execute_process(COMMAND "${CMAKE_COMMAND}" --install "${sdk}/build" --config Release
    --component Development --prefix "${sdk}" COMMAND_ERROR_IS_FATAL ANY)
  file(TOUCH "${sdk}/complete-33.0.3")
endif()
list(APPEND CMAKE_PREFIX_PATH "${deps}/obs-deps-2026-10-23-x64"
  "${deps}/obs-deps-qt6-2026-10-23-x64" "${sdk}")
