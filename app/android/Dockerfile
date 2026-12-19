# Android APK built in Docker (no local Android Studio / JDK / SDK needed). Build context: app/.
# Signing key, its passwords and google-services.json come in as BuildKit secrets: never in a layer.
# Usage: app/README.md, "Release APK in Docker".

FROM eclipse-temurin:21-jdk-noble AS build

# Node 24 (Capacitor 9 needs 22+; the repo uses 24) from the official image.
COPY --from=node:24-bookworm-slim /usr/local/bin/node /usr/local/bin/node
COPY --from=node:24-bookworm-slim /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && apt-get update && apt-get install -y --no-install-recommends unzip curl && rm -rf /var/lib/apt/lists/*

# Android SDK: command-line tools + platform 37 (compileSdk); AGP fetches build-tools itself.
ENV ANDROID_HOME=/opt/android-sdk
ARG CMDLINE_TOOLS=commandlinetools-linux-13114758_latest.zip
RUN mkdir -p $ANDROID_HOME/cmdline-tools \
 && curl -fsSL https://dl.google.com/android/repository/$CMDLINE_TOOLS -o /tmp/clt.zip \
 && unzip -q /tmp/clt.zip -d $ANDROID_HOME/cmdline-tools && mv $ANDROID_HOME/cmdline-tools/cmdline-tools $ANDROID_HOME/cmdline-tools/latest \
 && rm /tmp/clt.zip \
 && yes | $ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager --licenses > /dev/null \
 && $ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager "platform-tools" "platforms;android-37.0" > /dev/null

WORKDIR /src
# Java downloads timed out inside Docker Desktop (19 Dec); prefer IPv4 for the Maven fetches too.
ENV JAVA_TOOL_OPTIONS=-Djava.net.preferIPv4Stack=true

# Gradle itself, in its own cached layer. The wrapper's Java download times out inside Docker
# Desktop while curl works, so curl fetches the zip and the wrapper installs it from file.
# Checked out on Windows the wrapper has CRLF line endings.
COPY android/gradlew android/gradlew
COPY android/gradle/wrapper android/gradle/wrapper
RUN sed -i 's/\r$//' android/gradlew android/gradle/wrapper/gradle-wrapper.properties && chmod +x android/gradlew \
 && url=$(sed -n 's/^distributionUrl=//p' android/gradle/wrapper/gradle-wrapper.properties | sed 's/\\:/:/') \
 && curl -fsSL --retry 5 "$url" -o /opt/gradle-dist.zip \
 && sed -i 's#^distributionUrl=.*#distributionUrl=file\\:/opt/gradle-dist.zip#' android/gradle/wrapper/gradle-wrapper.properties \
 && (cd android && ./gradlew --no-daemon -q --version > /dev/null)

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .

# Baked in at build time (see .env.example).
ARG VITE_API_BASE
ARG VITE_PUSH_ENABLED=true
ARG VITE_GOOGLE_MAPS_API_KEY=
ARG APK_NAME=bindu-release.apk
RUN test -n "$VITE_API_BASE" || (echo "set --build-arg VITE_API_BASE=https://..." && exit 1)

RUN npm run build && npx cap sync android

# COPY . . brought back the CRLF wrapper and its https URL: use the cached Gradle again.
RUN sed -i 's/\r$//' android/gradlew && chmod +x android/gradlew \
 && sed -i 's#^distributionUrl=.*#distributionUrl=file\\:/opt/gradle-dist.zip#' android/gradle/wrapper/gradle-wrapper.properties

RUN --mount=type=secret,id=keystore,target=/src/android/keystore/bindu-release.jks,required=true \
    --mount=type=secret,id=keystore_props,target=/src/android/keystore.properties,required=true \
    --mount=type=secret,id=google_services,target=/src/android/app/google-services.json \
    cd android && ./gradlew --no-daemon -q assembleRelease \
 && mkdir /out && cp app/build/outputs/apk/release/app-release.apk /out/$APK_NAME

FROM scratch AS apk
COPY --from=build /out/ /
