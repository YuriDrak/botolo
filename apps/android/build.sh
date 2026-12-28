#!/usr/bin/env bash
# Builds the Android app with the SDK's own tools: no Gradle, no libraries.
#   apps/android/build.sh OUT.apk        signed with BOTOLO_KEYSTORE (and BOTOLO_KEYSTORE_PASS_FILE)
set -euo pipefail
cd "$(dirname "$(realpath "${BASH_SOURCE[0]}")")"
OUT=$(realpath -m "${OLDPWD:-.}/${1:?where the apk goes}"); [[ $1 == /* ]] && OUT=$1
SDK=${ANDROID_HOME:-$HOME/Android/Sdk}
TOOLS=$SDK/build-tools/${BUILD_TOOLS:-36.0.0}
JAR=$SDK/platforms/android-36/android.jar
: "${BOTOLO_KEYSTORE:?the signing key (an update must be signed with the same one)}" "${BOTOLO_KEYSTORE_PASS_FILE:?}"
W=$(mktemp -d); trap 'rm -rf -- "${W:?}"' EXIT
"$TOOLS/aapt2" compile --dir res -o "$W/res.zip"
"$TOOLS/aapt2" link -I "$JAR" --manifest AndroidManifest.xml --java "$W/gen" -o "$W/app.apk" \
  --min-sdk-version 26 --target-sdk-version 36 --version-code "${VERSION_CODE:-1}" --version-name "${VERSION_NAME:-1.0.0}" "$W/res.zip"
mapfile -t SOURCES < <(find src "$W/gen" -name '*.java')
javac -Xlint:-options -source 11 -target 11 -classpath "$JAR" -d "$W/classes" "${SOURCES[@]}"
mapfile -t CLASSES < <(find "$W/classes" -name '*.class')
mkdir "$W/dex"; "$TOOLS/d8" --release --min-api 26 --lib "$JAR" --output "$W/dex" "${CLASSES[@]}"
(cd "$W/dex" && jar uf "$W/app.apk" classes.dex)
"$TOOLS/zipalign" -f -p 4 "$W/app.apk" "$W/aligned.apk"
"$TOOLS/apksigner" sign --ks "$BOTOLO_KEYSTORE" --ks-pass "file:$BOTOLO_KEYSTORE_PASS_FILE" --out "$OUT" "$W/aligned.apk"
"$TOOLS/apksigner" verify --print-certs "$OUT" | head -2
