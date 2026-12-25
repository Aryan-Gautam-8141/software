#!/usr/bin/env bash
# Portable macOS / Linux APK Builder for VandeTrack
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"

echo "1/4 Building static Next.js bundle for APK..."
cd "$REPO_ROOT/apps/web"
NEXT_EXPORT=true NEXT_PUBLIC_API_URL="${NEXT_PUBLIC_API_URL:-http://192.168.1.3:4000}" npm run build

echo "2/4 Syncing Capacitor Android project..."
npx cap sync android

echo "3/4 Compiling debug APK via Gradle..."
cd "$REPO_ROOT/apps/web/android"
chmod +x ./gradlew
./gradlew assembleDebug --no-daemon

echo "4/4 Copying APK to $REPO_ROOT/VandeTrack.apk..."
cp -f "$REPO_ROOT/apps/web/android/app/build/outputs/apk/debug/app-debug.apk" "$REPO_ROOT/VandeTrack.apk"
ls -lh "$REPO_ROOT/VandeTrack.apk"
