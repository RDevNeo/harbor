#!/bin/bash
# Build Hub for Android -> android/build/hub-android.apk, and the same app code alone ->
# hub-phone-code.zip beside it. Hub is Harbor's Android app rebranded: applicationId dev.hub.app
# (aapt2 --rename-manifest-package below; the Java classes stay in dev.harbor.app), hub:// links,
# paired with Hub's PCs only (Pair.java, PROTOCOL.md "Hub pairing"), so it installs and runs beside
# Harbor and Person Hub. Signed with Harbor's keystore by default (the variables below pick another) (CODE_OUT=<path> elsewhere). No Gradle: aapt2 + javac + d8 +
# zipalign + apksigner straight from an Android SDK. Third-party code: sherpa-onnx's Java bindings,
# vendored as source in third_party/sherpa-onnx, and the few Google Play services client libraries
# Gmail's native sign-in needs (below, third_party/play-services/NOTICE).
#
# Version: versionName is ts/package.json's version; versionCode is major*1000000 + minor*1000 + patch
# (0.7.0 -> 7000), so the app the desktop serves and the one on the phone compare as numbers.
#
# Toolchain: $ANDROID_BUILD (default ~/.local/opt/android-build, holding jdk/ and sdk/), else
# $ANDROID_HOME (or $ANDROID_SDK_ROOT) with javac on PATH, as on the release's GitHub runner
# (.github/runner/android.sh: JDK 17 and the runner's SDK).
#
# Signing: every build must be signed with the same key, or phones need an uninstall first.
#   ANDROID_KEYSTORE       keystore path (default ~/.local/share/harbor-android/harbor-android.jks)
#   ANDROID_KEYSTORE_PASS  its password (default: the file next to it, harbor-android.pass)
#   ANDROID_KEY_ALIAS      key alias (default harbor)
# OUT=<path> writes the APK elsewhere. UNSIGNED=1 stops before signing (CI signs it elsewhere).
#
# Shell and code (android/README.md): the APK is the shell (android/shell: the manifest's factory,
# the loader, the verifier; AndroidManifest.xml, res/, the native libraries) plus the app's code
# built in; harbor-phone-code.zip is that code alone (its dex, fonts and logos, and
# harbor-code.properties: code, version, minShell), which phones on Android 9+ download and run
# without installing an APK. The code is compiled without R (it finds resources by name), so the
# shell's resources can change under it. android/shell/lock.sh check stops the build when the
# shell's inputs changed without a version bump. HARBOR_CODE_VERSION=X.Y.Z gives the code zip
# another version than the APK (tests of the loader: a code newer than the APK it runs on).
#
# Accounts (Account.java, android/PROTOCOL.md "Accounts"): HUB_ACCOUNTS_URL (empty: pairing only), HUB_CLERK_URL, HUB_CLERK_CLIENT_ID
# and HUB_GOOGLE_WEB_CLIENT_ID replace the built-in values (test builds against fakes; an http:// URL
# to 127.0.0.1 also lets the app talk plain HTTP to loopback, for `adb reverse`).
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(dirname "$HERE")

TOOLS=${ANDROID_BUILD:-$HOME/.local/opt/android-build}
if [ -d "$TOOLS/sdk" ]; then
  SDK=$TOOLS/sdk
  [ -d "$TOOLS/jdk" ] && export JAVA_HOME=$TOOLS/jdk PATH=$TOOLS/jdk/bin:$PATH
else
  SDK=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
  [ -n "$SDK" ] || { echo "no Android SDK: set ANDROID_BUILD or ANDROID_HOME" >&2; exit 1; }
fi
BT=$SDK/build-tools/${BUILD_TOOLS:-34.0.0}
JAR=$SDK/platforms/android-${PLATFORM:-34}/android.jar
[ -x "$BT/aapt2" ] && [ -f "$JAR" ] || { echo "missing build-tools or platform in $SDK" >&2; exit 1; }

VER=$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' "$ROOT/ts/package.json" | head -1)
IFS=.- read -r MA MI PA _ <<< "$VER"
CODE=$((MA * 1000000 + MI * 1000 + PA))
SHELL_VERSION=$("$HERE/shell/lock.sh" check)
CVER=${HARBOR_CODE_VERSION:-$VER}
case "$CVER" in *[!0-9.]*|"") echo "bad HARBOR_CODE_VERSION" >&2; exit 1 ;; esac
IFS=. read -r MA MI PA <<< "$CVER"
CCODE=$((MA * 1000000 + MI * 1000 + PA))
# Hub's own builds (ts/packages/update/src/phoneota.ts writes android/hub-code.env before the boat build; or
# HUB_CODE/HUB_CODE_NAME in the environment): one number for the APK's versionCode, the code built into it and the
# code zip (the commit's time in seconds: it only grows along `hub`), and the desktop's name for it (0.194.0+abc1234).
if [ -f "$HERE/hub-code.env" ]; then
  HUB_CODE=${HUB_CODE:-$(sed -n 's/^HUB_CODE=\([0-9]*\)$/\1/p' "$HERE/hub-code.env")}
  HUB_CODE_NAME=${HUB_CODE_NAME:-$(sed -n 's/^HUB_CODE_NAME=\([0-9a-f.+]*\)$/\1/p' "$HERE/hub-code.env")}
fi
if [ -n "${HUB_CODE:-}" ]; then
  [[ "$HUB_CODE" =~ ^[0-9]{1,10}$ && "${HUB_CODE_NAME:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+(\+[0-9a-f]{4,40})?$ ]] || { echo "bad HUB_CODE / HUB_CODE_NAME" >&2; exit 1; }
  CODE=$HUB_CODE CCODE=$HUB_CODE VER=$HUB_CODE_NAME CVER=$HUB_CODE_NAME
fi

KEY=${ANDROID_KEYSTORE:-$HOME/.local/share/harbor-android/harbor-android.jks}
ALIAS=${ANDROID_KEY_ALIAS:-harbor}
if [ -n "${ANDROID_KEYSTORE_PASS:-}" ]; then KSPASS="env:ANDROID_KEYSTORE_PASS"
else KSPASS="file:${KEY%.jks}.pass"; fi
[ -n "${UNSIGNED:-}" ] || [ -f "$KEY" ] || { echo "no signing keystore at $KEY (see the header of this script)" >&2; exit 1; }

OUT=${OUT:-$HERE/build/hub-android.apk}
CODE_OUT=${CODE_OUT:-$(dirname "$OUT")/hub-phone-code.zip}
# Hub's applicationId: the manifest keeps package dev.harbor.app (its classes' package and the
# relative names), aapt2 renames the installed package and the resource table's to this.
APP_ID=${HUB_APP_ID:-dev.hub.app}
mkdir -p "$(dirname "$OUT")" "$(dirname "$CODE_OUT")"
CODE_OUT=$(cd "$(dirname "$CODE_OUT")" && pwd)/$(basename "$CODE_OUT")
W=$(mktemp -d); trap 'kill $(jobs -p) 2>/dev/null || true; wait 2>/dev/null || true; rm -rf "$W"' EXIT

# Harbor's own fonts (Geist, Geist Mono, the Lucide icon subset), shared with the desktop.
mkdir -p "$W/assets/fonts"
cp "$ROOT/assets/fonts/"{Geist-Regular,Geist-SemiBold,GeistMono-Regular,lucide}.ttf "$W/assets/fonts/"
# And the providers' logos (48×48 alpha masks or RGBA), as the desktop draws them.
mkdir -p "$W/assets/logos"
cp "$ROOT/assets/logos/"p-*.{a8,rgba} "$W/assets/logos/"
# GitHub's mark, for the GitHub repository rows of Add project (NewProject).
cp "$ROOT/assets/logos/github.a8" "$W/assets/logos/"
# WhatsApp's, for its sheet's row (WhatsApp.java), as the desktop's Integrations card has it.
cp "$ROOT/assets/logos/whatsapp.a8" "$W/assets/logos/"
# The Blox Survivors game's icon (64×64 RGBA), for its tab under a person's store (PersonsPanel), as the desktop's.
cp "$ROOT/assets/logos/blox-survivors.rgba" "$W/assets/logos/"

# Dictation on the phone (Voice, Asr): sherpa-onnx's JNI library (onnxruntime linked in) and
# Silero VAD's model, pinned by SHA-256 and cached between builds. ANDROID_ABIS picks the ABIs
# packaged (default arm64-v8a armeabi-v7a: phones with a 32-bit Android refuse an APK without
# their ABI, INSTALL_FAILED_NO_MATCHING_ABIS; add x86_64 for the emulator). See
# third_party/sherpa-onnx/NOTICE.
SHERPA=2.0.1
SHERPA_SHA=fe1c9ceffd86770218a1d4bba6b410d6f726b2b8dda6a5488499b05250b53aea
VAD_SHA=9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6
DEPS=${HARBOR_ANDROID_DEPS:-${XDG_CACHE_HOME:-$HOME/.cache}/harbor-android-deps}
mkdir -p "$DEPS"
fetch() { # url sha256 file
  if [ -f "$3" ] && echo "$2  $3" | sha256sum -c --quiet >/dev/null 2>&1; then return; fi
  curl -fsSL --retry 3 "$1" -o "$3.part"
  echo "$2  $3.part" | sha256sum -c --quiet >/dev/null 2>&1 || { echo "checksum mismatch: $1" >&2; rm -f "$3.part"; exit 1; }
  mv "$3.part" "$3"
}
fetch "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx" "$VAD_SHA" "$DEPS/silero_vad.onnx"
cp "$DEPS/silero_vad.onnx" "$W/assets/"
# Asr.ABIS lists these: on any other ABI the app doesn't load the library (#97). The libraries are
# kept unpacked in $DEPS (the archive is 35 MB of bzip2: a pass over it takes seconds), all the
# missing ABIs from one pass.
ABIS=${ANDROID_ABIS:-arm64-v8a armeabi-v7a}
sherpa_libs() {
  local d="$DEPS/sherpa-onnx-$SHERPA-jni" want=() abi
  for abi in $ABIS; do [ -f "$d/$abi/libsherpa-onnx-jni.so" ] || want+=("./jniLibs/$abi/libsherpa-onnx-jni.so"); done
  if [ ${#want[@]} != 0 ]; then
    fetch "https://github.com/k2-fsa/sherpa-onnx/releases/download/v$SHERPA/sherpa-onnx-v$SHERPA-android-static-link-onnxruntime.tar.bz2" \
      "$SHERPA_SHA" "$DEPS/sherpa-onnx-$SHERPA-android.tar.bz2"
    rm -rf "$d.part" && mkdir -p "$d.part" "$d"
    tar xjf "$DEPS/sherpa-onnx-$SHERPA-android.tar.bz2" -C "$d.part" --strip-components=2 "${want[@]}"
    for abi in "$d.part"/*; do rm -rf "$d/${abi##*/}" && mv "$abi" "$d/"; done
    rm -rf "$d.part"
  fi
  for abi in $ABIS; do mkdir -p "$W/lib/$abi" && cp "$d/$abi/libsherpa-onnx-jni.so" "$W/lib/$abi/"; done
}

# Gmail's native consent (Gmail.java): Google's AuthorizationClient only ships in Play services'
# client libraries, and it needs only these (Kotlin, AndroidX fragments and the rest of
# play-services-auth's dependency list aren't reached by it). Pinned by SHA-256, cached between
# builds, their classes dexed as they are.
GMS=https://dl.google.com/android/maven2/com/google/android/gms
LIBS=()
aar() { # name version sha256
  fetch "$GMS/$1/$2/$1-$2.aar" "$3" "$DEPS/$1-$2.aar"
  mkdir -p "$W/libs/$1"
  unzip -qo "$DEPS/$1-$2.aar" classes.jar -d "$W/libs/$1"
  LIBS+=("$W/libs/$1/classes.jar")
}
aar play-services-auth 22.0.0 0897c1ad398cae3f7a743a24d66373cc7440e63d11e7429ed9a17a77a61c96dc
aar play-services-basement 18.9.0 c6ed7236b1b3ce0296b508a5c0a09108fd52d83559d35cad2639505cd04ab255
aar play-services-base 18.5.0 59a5c0c2da12311d75d965ce1f419498536b1a167fb28ff7dfc2dfd9cefa4157
aar play-services-tasks 18.2.0 7f2aaa8f502068eaf54356ca92aec04271d6e7c416c52c45c0d23440fcbd1654
fetch https://dl.google.com/android/maven2/androidx/collection/collection/1.1.0/collection-1.1.0.jar \
  632a0e5407461de774409352940e292a291037724207a787820c77daf7d33b72 "$DEPS/collection-1.1.0.jar"
LIBS+=("$DEPS/collection-1.1.0.jar")
LIBCP=$(IFS=:; echo "${LIBS[*]}")

# Where the app signs in (Config.java): RDevNeo's Clerk app and account service by default.
# Hub: accounts come from Hub's own account service only (a deploy of worker/ as hub-accounts,
# its phone redirect bouncing to hub://oauth), never Harbor's. HUB_ACCOUNTS_URL empty (the
# set (default Hub's hub-accounts.rdevneo.workers.dev): it also signs in; HUB_ACCOUNTS_URL= (empty): it only pairs by QR code (Pair.java) and shows its
# workspaces, and pairing keeps working. Clerk defaults to the same instance as Harbor's (the
# same Google sign-in and workspaces); HUB_CLERK_CLIENT_ID names Hub's own OAuth app there.
CLERK_URL=${HUB_CLERK_URL:-https://maximum-feline-2818.clerk.accounts.dev}
CLERK_CLIENT=${HUB_CLERK_CLIENT_ID:-FWUnta6BgUIwVT9O}
ACCOUNTS_URL=${HUB_ACCOUNTS_URL-https://hub-accounts.rdevneo.workers.dev}
case "$ACCOUNTS_URL" in *harbor-accounts.rdevneo*) echo "HUB_ACCOUNTS_URL is Harbor's account service: Hub needs its own" >&2; exit 1 ;; esac
# Harbor's Google Cloud Web client id: set, Android 14+ signs in with its own account picker
# (Credential Manager); empty, the browser through Clerk. Fill it once the Google Cloud clients exist.
GOOGLE_WEB_CLIENT=${HUB_GOOGLE_WEB_CLIENT_ID-}
case "$GOOGLE_WEB_CLIENT" in *[\\\"]*) echo "bad Google client id" >&2; exit 1 ;; esac
# A screenshot build (scripts/boat/phoneshot, Rig.java): signed in to nobody, it knows one PC, a hub
# on 127.0.0.1:$HARBOR_RIG_PORT (adb reverse) taking the token $HARBOR_RIG_TOKEN. Unset: off.
RIG_PORT=${HARBOR_RIG_PORT:-0} RIG_TOKEN=${HARBOR_RIG_TOKEN-}
case "$RIG_PORT" in *[!0-9]*|"") echo "bad HARBOR_RIG_PORT" >&2; exit 1 ;; esac
case "$RIG_TOKEN" in *[\\\"]*) echo "bad HARBOR_RIG_TOKEN" >&2; exit 1 ;; esac
for v in "$CLERK_URL" "$CLERK_CLIENT"; do
  case "$v" in *[\\\"]*|"") echo "bad accounts setting: $v" >&2; exit 1 ;; esac
done
case "$ACCOUNTS_URL" in *[\\\"]*) echo "bad HUB_ACCOUNTS_URL" >&2; exit 1 ;; esac
mkdir -p "$W/gen/dev/harbor/app"
cat > "$W/gen/dev/harbor/app/Config.java" <<JAVA
package dev.harbor.app;

/** Generated by android/build.sh: where the app signs in. */
final class Config {
    static final String CLERK_URL = "${CLERK_URL%/}";
    static final String CLERK_CLIENT_ID = "$CLERK_CLIENT";
    static final String ACCOUNTS_URL = "${ACCOUNTS_URL%/}";
    static final String GOOGLE_WEB_CLIENT_ID = "$GOOGLE_WEB_CLIENT";
    static final int RIG_PORT = $((10#$RIG_PORT));
    static final String RIG_TOKEN = "$RIG_TOKEN";
}
JAVA
# The shell's: its version and the code built into this APK.
mkdir -p "$W/gen-shell/dev/harbor/shell"
cat > "$W/gen-shell/dev/harbor/shell/Built.java" <<JAVA
package dev.harbor.shell;

/** Generated by android/build.sh: this shell's version (android/shell/shell.lock) and the app code
 *  built into the APK. */
final class Built {
    static final int SHELL = $SHELL_VERSION;
    static final long CODE = $CODE;
    static final String NAME = "$VER";
}
JAVA
cp -r "$HERE/res" "$W/res"
case "$CLERK_URL $ACCOUNTS_URL" in
  *http://127.0.0.1*)
    cat > "$W/res/xml/network.xml" <<XML
<?xml version="1.0" encoding="utf-8"?>
<!-- A test build: plain HTTP to the fake sign-in services on loopback only. -->
<network-security-config>
    <base-config cleartextTrafficPermitted="false" />
    <domain-config cleartextTrafficPermitted="true"><domain includeSubdomains="false">127.0.0.1</domain></domain-config>
</network-security-config>
XML
    ;;
esac
"$BT/aapt2" compile --dir "$W/res" -o "$W/res.zip"
# No R.java: the app's code is also the code zip, which must run on shells whose resource ids
# differ; it looks resources up by name (Ui.res).
"$BT/aapt2" link -I "$JAR" --manifest "$HERE/AndroidManifest.xml" -o "$W/base.apk" "$W/res.zip" \
  --rename-manifest-package "$APP_ID" --rename-resources-package "$APP_ID" \
  -A "$W/assets" --min-sdk-version 26 --target-sdk-version 34 \
  --version-code "$CODE" --version-name "$VER"
# The native libraries (sherpa-onnx's) go into the APK in the background, beside compiling, the
# tests and dexing.
(
  sherpa_libs
  cd "$W" && zip -qr base.apk lib
) & libs=$!
# The shell first (Android's classes only), then the app's code against it.
javac -source 11 -target 11 -encoding UTF-8 -nowarn -Xlint:-options -classpath "$JAR" -d "$W/shell" \
  $(find "$HERE/shell/src" "$W/gen-shell" -name '*.java')
javac -source 11 -target 11 -encoding UTF-8 -nowarn -Xlint:-options -classpath "$JAR:$LIBCP:$W/shell" -d "$W/classes" \
  $(find "$HERE/src" "$HERE/third_party/sherpa-onnx/src" "$W/gen" -name '*.java')
echo "[${SECONDS}s] compiled"
# The unit tests (test/*Test.java: plain Java, each a main that exits non-zero on a failure) on this
# JVM before packaging: compiled together, run one after another in one JVM, beside dexing.
TESTS=()
for t in "$HERE"/test/*Test.java; do
  pkg=$(sed -n 's/^package \([a-z.]*\);.*/\1/p' "$t" | head -1)
  TESTS+=("${pkg:-dev.harbor.app}.$(basename "$t" .java)")
done
cat > "$W/RunTests.java" <<'JAVA'
public final class RunTests {
    public static void main(String[] names) throws Throwable {
        for (String n : names) {
            try {
                Class.forName(n).getMethod("main", String[].class).invoke(null, (Object) new String[0]);
            } catch (java.lang.reflect.InvocationTargetException e) {
                System.err.println(n + " threw:");
                e.getCause().printStackTrace();
                System.exit(1);
            }
        }
        System.exit(0);
    }
}
JAVA
javac -source 11 -target 11 -encoding UTF-8 -nowarn -Xlint:-options -classpath "$W/classes:$W/shell" -d "$W/test" \
  "$W/RunTests.java" "$HERE"/test/*Test.java
java -cp "$W/classes:$W/shell:$W/test" RunTests "${TESTS[@]}" & tests=$!
# The app's code and the shell dexed apart: the code's dex files are the code zip's too, and the
# APK holds both (the shell's after the code's: classesN.dex).
mkdir -p "$W/dex-code" "$W/dex-shell"
"$BT/d8" --release --lib "$JAR" --classpath "$W/shell" --min-api 26 --output "$W/dex-code" $(find "$W/classes" -name '*.class') "${LIBS[@]}"
"$BT/d8" --release --lib "$JAR" --min-api 26 --output "$W/dex-shell" $(find "$W/shell" -name '*.class')
n=$(ls "$W/dex-code"/classes*.dex | wc -l)
cp "$W/dex-code"/classes*.dex "$W/"
cp "$W/dex-shell/classes.dex" "$W/classes$((n + 1)).dex"
echo "[${SECONDS}s] dexed"
# The code zip: its dex files, the fonts and logos it draws with, and what it says about itself.
mkdir -p "$W/code/assets"
cp "$W/dex-code"/classes*.dex "$W/code/"
cp -r "$W/assets/fonts" "$W/assets/logos" "$W/code/assets/"
printf 'code=%s\nversion=%s\nminShell=%s\n' "$CCODE" "$CVER" "$SHELL_VERSION" > "$W/code/harbor-code.properties"
rm -f "$CODE_OUT"
(cd "$W/code" && TZ=UTC find . -exec touch -d 2000-01-01T00:00:00 {} + && LC_ALL=C find . -type f | sed 's|^\./||' | LC_ALL=C sort | zip -qX -9 "$CODE_OUT" -@)
echo "built $(basename "$CODE_OUT") $CVER (code $CCODE, shell $SHELL_VERSION, $(du -h "$CODE_OUT" | cut -f1))"
wait $tests || { echo "an Android unit test failed" >&2; exit 1; }
wait $libs || { echo "packaging the native libraries failed" >&2; exit 1; }
echo "[${SECONDS}s] tested, libraries in"
(cd "$W" && zip -qj base.apk classes*.dex)
"$BT/zipalign" -f 4 "$W/base.apk" "$W/aligned.apk"
if [ -n "${UNSIGNED:-}" ]; then
  cp "$W/aligned.apk" "$OUT"
  echo "built $(basename "$OUT") $VER (versionCode $CODE, unsigned)"
  exit 0
fi
"$BT/apksigner" sign --ks "$KEY" --ks-pass "$KSPASS" --ks-key-alias "$ALIAS" --out "$OUT" "$W/aligned.apk"
rm -f "$OUT.idsig"
echo "built $(basename "$OUT") $VER (versionCode $CODE, $(du -h "$OUT" | cut -f1))"
