import test from 'node:test';
import assert from 'node:assert/strict';

import withAndroidReleaseSigning from '../with-android-release-signing.js';

const {
  SIGNING_PROPERTIES_ENV,
  REQUIRE_RELEASE_SIGNING_ENV,
  LOADER_START_MARKER,
  LOADER_END_MARKER,
  CONFIG_START_MARKER,
  CONFIG_END_MARKER,
  BUILD_TYPE_START_MARKER,
  BUILD_TYPE_END_MARKER,
  applyAndroidReleaseSigning,
} = withAndroidReleaseSigning;

const EXPO_58_BUILD_GRADLE_FIXTURE = `apply plugin: "com.android.application"
apply plugin: "org.jetbrains.kotlin.android"
apply plugin: "com.facebook.react"

def enableMinifyInReleaseBuilds = (findProperty('android.enableMinifyInReleaseBuilds') ?: false).toBoolean()

android {
    namespace 'com.screepsmobile.app'
    defaultConfig {
        applicationId 'com.screepsmobile.app'
        versionCode 1
        versionName "0.1.0"
    }
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution! In production, you need to generate your own keystore file.
            // see https://reactnative.dev/docs/signed-apk-android.
            signingConfig signingConfigs.debug
            def enableShrinkResources = findProperty('android.enableShrinkResourcesInReleaseBuilds') ?: 'false'
            shrinkResources enableShrinkResources.toBoolean()
            minifyEnabled enableMinifyInReleaseBuilds
        }
    }
}
`;

test('applyAndroidReleaseSigning injects loader, signingConfigs.release, and buildTypes.release wiring', () => {
  const output = applyAndroidReleaseSigning(EXPO_58_BUILD_GRADLE_FIXTURE);

  assert.ok(output.includes(LOADER_START_MARKER));
  assert.ok(output.includes(LOADER_END_MARKER));
  assert.ok(output.includes(CONFIG_START_MARKER));
  assert.ok(output.includes(CONFIG_END_MARKER));
  assert.ok(output.includes(BUILD_TYPE_START_MARKER));
  assert.ok(output.includes(BUILD_TYPE_END_MARKER));

  // Verify env var names and fail-closed GradleException checks
  assert.ok(output.includes(`System.getenv("${SIGNING_PROPERTIES_ENV}")`));
  assert.ok(output.includes(`System.getenv("${REQUIRE_RELEASE_SIGNING_ENV}")`));
  assert.ok(output.includes('new java.util.Properties()'));
  assert.ok(output.includes('throw new GradleException('));

  // Verify V2/V3 signing and conditional release signingConfig
  assert.ok(output.includes('enableV2Signing true'));
  assert.ok(output.includes('enableV3Signing true'));
  assert.ok(
    output.includes(
      'signingConfig screepsReleaseSigningProps != null ? signingConfigs.release : signingConfigs.debug',
    ),
  );

  // Debug buildType remains untouched on signingConfigs.debug
  assert.match(output, /debug\s*\{\s*signingConfig signingConfigs\.debug\s*\}/);

  // Loader block is placed before `android {`
  assert.ok(output.indexOf(LOADER_START_MARKER) < output.indexOf('\nandroid {'));
});

test('applyAndroidReleaseSigning is strictly idempotent across repeated invocations', () => {
  const firstPass = applyAndroidReleaseSigning(EXPO_58_BUILD_GRADLE_FIXTURE);
  const secondPass = applyAndroidReleaseSigning(firstPass);
  const thirdPass = applyAndroidReleaseSigning(secondPass);

  assert.equal(secondPass, firstPass);
  assert.equal(thirdPass, firstPass);

  for (const marker of [
    LOADER_START_MARKER,
    LOADER_END_MARKER,
    CONFIG_START_MARKER,
    CONFIG_END_MARKER,
    BUILD_TYPE_START_MARKER,
    BUILD_TYPE_END_MARKER,
  ]) {
    const occurrences = firstPass.split(marker).length - 1;
    assert.equal(occurrences, 1, `Expected marker ${marker} exactly once`);
  }
});

test('applyAndroidReleaseSigning throws descriptive errors when template blocks are missing', () => {
  assert.throws(
    () => applyAndroidReleaseSigning('apply plugin: "com.android.application"\n'),
    /Could not find top-level "android \{" block/,
  );

  assert.throws(
    () =>
      applyAndroidReleaseSigning(`android {
    buildTypes {
        release {
            signingConfig signingConfigs.debug
        }
    }
}
`),
    /Could not find "signingConfigs \{" block/,
  );

  assert.throws(
    () =>
      applyAndroidReleaseSigning(`android {
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
        }
    }
}
`),
    /Could not find "buildTypes \{" block/,
  );

  assert.throws(
    () =>
      applyAndroidReleaseSigning(`android {
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
    }
}
`),
    /Could not find "release \{" block/,
  );

  assert.throws(
    () =>
      applyAndroidReleaseSigning(`android {
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
        }
    }
    buildTypes {
        release {
            minifyEnabled true
        }
    }
}
`),
    /Could not find "signingConfig signingConfigs\.debug"/,
  );
});

test('applyAndroidReleaseSigning rejects corrupted partial markers', () => {
  const corrupted = `${LOADER_START_MARKER}\n${EXPO_58_BUILD_GRADLE_FIXTURE}`;
  assert.throws(
    () => applyAndroidReleaseSigning(corrupted),
    /Corrupted release signing markers/,
  );
});
