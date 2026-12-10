const {withAppBuildGradle} = require('expo/config-plugins');

const SIGNING_PROPERTIES_ENV = 'SCREEPS_MOBILE_SIGNING_PROPERTIES';
const REQUIRE_RELEASE_SIGNING_ENV = 'ANDROID_REQUIRE_RELEASE_SIGNING';

const LOADER_START_MARKER = '// @screeps-mobile-release-signing:start';
const LOADER_END_MARKER = '// @screeps-mobile-release-signing:end';

const CONFIG_START_MARKER = '// @screeps-mobile-release-signing-config:start';
const CONFIG_END_MARKER = '// @screeps-mobile-release-signing-config:end';

const BUILD_TYPE_START_MARKER = '// @screeps-mobile-release-signing-build-type:start';
const BUILD_TYPE_END_MARKER = '// @screeps-mobile-release-signing-build-type:end';

function buildLoaderBlock() {
  return [
    LOADER_START_MARKER,
    `def screepsSigningPropertiesPath = System.getenv("${SIGNING_PROPERTIES_ENV}")?.trim()`,
    `def screepsRequireReleaseSigning = (System.getenv("${REQUIRE_RELEASE_SIGNING_ENV}") ?: "").trim().equalsIgnoreCase("true")`,
    'def screepsReleaseSigningProps = null',
    'def screepsReleaseKeystoreFile = null',
    '',
    'if (screepsSigningPropertiesPath) {',
    '    def propsFile = file(screepsSigningPropertiesPath)',
    '    if (!propsFile.exists()) {',
    '        if (screepsRequireReleaseSigning) {',
    `            throw new GradleException("Release signing properties file not found at ${SIGNING_PROPERTIES_ENV}=\${screepsSigningPropertiesPath}")`,
    '        }',
    '    } else {',
    '        def loadedProps = new java.util.Properties()',
    '        propsFile.withInputStream { stream ->',
    '            loadedProps.load(stream)',
    '        }',
    '        def requiredKeys = ["storeFile", "storePassword", "keyAlias", "keyPassword"]',
    '        def missingKeys = requiredKeys.findAll { key -> !(loadedProps.getProperty(key)?.trim()) }',
    '        if (!missingKeys.isEmpty()) {',
    '            if (screepsRequireReleaseSigning) {',
    '                throw new GradleException("Release signing properties missing required keys: ${missingKeys.join(\', \')}")',
    '            }',
    '        } else {',
    '            def rawStoreFile = loadedProps.getProperty("storeFile").trim()',
    '            def candidateStoreFile = new File(rawStoreFile)',
    '            if (!candidateStoreFile.isAbsolute()) {',
    '                candidateStoreFile = new File(propsFile.parentFile, rawStoreFile)',
    '            }',
    '            if (!candidateStoreFile.exists()) {',
    '                if (screepsRequireReleaseSigning) {',
    '                    throw new GradleException("Release keystore file not found: ${candidateStoreFile.absolutePath}")',
    '                }',
    '            } else {',
    '                screepsReleaseSigningProps = loadedProps',
    '                screepsReleaseKeystoreFile = candidateStoreFile',
    '            }',
    '        }',
    '    }',
    '} else if (screepsRequireReleaseSigning) {',
    `    throw new GradleException("${REQUIRE_RELEASE_SIGNING_ENV}=true requires ${SIGNING_PROPERTIES_ENV} to be set")`,
    '}',
    LOADER_END_MARKER,
  ].join('\n');
}

function buildSigningConfigBlock(indent) {
  return [
    `${indent}${CONFIG_START_MARKER}`,
    `${indent}if (screepsReleaseSigningProps != null && screepsReleaseKeystoreFile != null) {`,
    `${indent}    release {`,
    `${indent}        storeFile screepsReleaseKeystoreFile`,
    `${indent}        storePassword screepsReleaseSigningProps.getProperty("storePassword")`,
    `${indent}        keyAlias screepsReleaseSigningProps.getProperty("keyAlias").trim()`,
    `${indent}        keyPassword screepsReleaseSigningProps.getProperty("keyPassword")`,
    `${indent}        enableV2Signing true`,
    `${indent}        enableV3Signing true`,
    `${indent}    }`,
    `${indent}}`,
    `${indent}${CONFIG_END_MARKER}`,
  ].join('\n');
}

function buildReleaseSigningConfigLineBlock(indent) {
  return [
    `${indent}${BUILD_TYPE_START_MARKER}`,
    `${indent}signingConfig screepsReleaseSigningProps != null ? signingConfigs.release : signingConfigs.debug`,
    `${indent}${BUILD_TYPE_END_MARKER}`,
  ].join('\n');
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Replace an existing marker-delimited block if present.
 * Returns { replaced: boolean, contents: string }.
 */
function replaceMarkedBlock(contents, startMarker, endMarker, buildBlock) {
  const hasStart = contents.includes(startMarker);
  const hasEnd = contents.includes(endMarker);

  if (hasStart !== hasEnd) {
    throw new Error(
      `Corrupted release signing markers in android/app/build.gradle: expected both "${startMarker}" and "${endMarker}".`,
    );
  }

  if (!hasStart) {
    return {replaced: false, contents};
  }

  const blockRegex = new RegExp(
    `^([ \\t]*)${escapeRegExp(startMarker)}[\\s\\S]*?^[ \\t]*${escapeRegExp(endMarker)}`,
    'm',
  );

  const match = blockRegex.exec(contents);
  if (!match) {
    throw new Error(
      `Malformed release signing marker block between "${startMarker}" and "${endMarker}" in android/app/build.gradle.`,
    );
  }

  const indent = match[1] || '';
  const replacement = buildBlock(indent);
  const updated =
    contents.slice(0, match.index) +
    replacement +
    contents.slice(match.index + match[0].length);

  return {replaced: true, contents: updated};
}

/**
 * Find the character range [openBraceIndex, closeBraceIndex] of a named Groovy block
 * such as `android { ... }`, `signingConfigs { ... }`, `buildTypes { ... }`, or `release { ... }`.
 */
function findNamedBlock(contents, blockName, searchStart = 0, searchEnd = contents.length) {
  const slice = contents.slice(searchStart, searchEnd);
  const headerRegex = new RegExp(`^([ \\t]*)${escapeRegExp(blockName)}\\s*\\{`, 'm');
  const match = headerRegex.exec(slice);
  if (!match) {
    return null;
  }

  const blockIndent = match[1] || '';
  const openBraceIndex = searchStart + match.index + match[0].length - 1;

  let depth = 0;
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = openBraceIndex; i < searchEnd; i += 1) {
    const ch = contents[i];
    const next = i + 1 < searchEnd ? contents[i + 1] : '';

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
      }
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }

    if (inSingleQuote) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === "'") {
        inSingleQuote = false;
      }
      continue;
    }

    if (inDoubleQuote) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === '"') {
        inDoubleQuote = false;
      }
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 1;
      continue;
    }

    if (ch === "'") {
      inSingleQuote = true;
      continue;
    }

    if (ch === '"') {
      inDoubleQuote = true;
      continue;
    }

    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return {
          indent: blockIndent,
          headerStart: searchStart + match.index,
          openBraceIndex,
          closeBraceIndex: i,
        };
      }
    }
  }

  throw new Error(
    `Unclosed "${blockName} {" block while patching android/app/build.gradle.`,
  );
}

/**
 * Pure, strictly idempotent transformation that injects env-driven Android
 * release signing support into Expo's generated android/app/build.gradle.
 *
 * @param {string} buildGradleContents
 * @returns {string}
 */
function applyAndroidReleaseSigning(buildGradleContents) {
  if (typeof buildGradleContents !== 'string') {
    throw new TypeError('buildGradleContents must be a string.');
  }

  const usesCrlf = buildGradleContents.includes('\r\n');
  let next = usesCrlf ? buildGradleContents.replace(/\r\n/g, '\n') : buildGradleContents;

  // 1. Top-level signing properties loader right before `android {`
  const loaderResult = replaceMarkedBlock(
    next,
    LOADER_START_MARKER,
    LOADER_END_MARKER,
    () => buildLoaderBlock(),
  );
  if (loaderResult.replaced) {
    next = loaderResult.contents;
  } else {
    const androidBlock = findNamedBlock(next, 'android');
    if (!androidBlock) {
      throw new Error(
        'Could not find top-level "android {" block in android/app/build.gradle.',
      );
    }
    const loaderBlock = buildLoaderBlock();
    next =
      next.slice(0, androidBlock.headerStart) +
      `${loaderBlock}\n\n` +
      next.slice(androidBlock.headerStart);
  }

  // 2. Conditional `release { ... }` entry inside `android.signingConfigs`
  const configResult = replaceMarkedBlock(
    next,
    CONFIG_START_MARKER,
    CONFIG_END_MARKER,
    indent => buildSigningConfigBlock(indent),
  );
  if (configResult.replaced) {
    next = configResult.contents;
  } else {
    const androidBlock = findNamedBlock(next, 'android');
    if (!androidBlock) {
      throw new Error(
        'Could not find top-level "android {" block in android/app/build.gradle.',
      );
    }
    const signingConfigsBlock = findNamedBlock(
      next,
      'signingConfigs',
      androidBlock.openBraceIndex + 1,
      androidBlock.closeBraceIndex,
    );
    if (!signingConfigsBlock) {
      throw new Error(
        'Could not find "signingConfigs {" block inside android { ... } in android/app/build.gradle.',
      );
    }

    const closingLineStart = next.lastIndexOf('\n', signingConfigsBlock.closeBraceIndex) + 1;
    const innerIndent = `${signingConfigsBlock.indent}    `;
    const configBlock = buildSigningConfigBlock(innerIndent);
    next =
      next.slice(0, closingLineStart) +
      `${configBlock}\n` +
      next.slice(closingLineStart);
  }

  // 3. Switch `buildTypes.release.signingConfig` to use release signing when loaded
  const buildTypeResult = replaceMarkedBlock(
    next,
    BUILD_TYPE_START_MARKER,
    BUILD_TYPE_END_MARKER,
    indent => buildReleaseSigningConfigLineBlock(indent),
  );
  if (buildTypeResult.replaced) {
    next = buildTypeResult.contents;
  } else {
    const androidBlock = findNamedBlock(next, 'android');
    if (!androidBlock) {
      throw new Error(
        'Could not find top-level "android {" block in android/app/build.gradle.',
      );
    }
    const buildTypesBlock = findNamedBlock(
      next,
      'buildTypes',
      androidBlock.openBraceIndex + 1,
      androidBlock.closeBraceIndex,
    );
    if (!buildTypesBlock) {
      throw new Error(
        'Could not find "buildTypes {" block inside android { ... } in android/app/build.gradle.',
      );
    }
    const releaseBlock = findNamedBlock(
      next,
      'release',
      buildTypesBlock.openBraceIndex + 1,
      buildTypesBlock.closeBraceIndex,
    );
    if (!releaseBlock) {
      throw new Error(
        'Could not find "release {" block inside android.buildTypes in android/app/build.gradle.',
      );
    }

    const releaseBody = next.slice(releaseBlock.openBraceIndex + 1, releaseBlock.closeBraceIndex);
    const signingConfigLineRegex = /^([ \t]*)signingConfig\s+signingConfigs\.debug\b[^\n]*$/m;
    const lineMatch = signingConfigLineRegex.exec(releaseBody);
    if (!lineMatch) {
      throw new Error(
        'Could not find "signingConfig signingConfigs.debug" inside android.buildTypes.release in android/app/build.gradle.',
      );
    }

    const absStart = releaseBlock.openBraceIndex + 1 + lineMatch.index;
    const absEnd = absStart + lineMatch[0].length;
    const replacement = buildReleaseSigningConfigLineBlock(lineMatch[1] || '');
    next = next.slice(0, absStart) + replacement + next.slice(absEnd);
  }

  return usesCrlf ? next.replace(/\n/g, '\r\n') : next;
}

/**
 * Expo Config Plugin to inject env-driven release signing into android/app/build.gradle.
 */
function withAndroidReleaseSigning(config) {
  return withAppBuildGradle(config, modConfig => {
    if (modConfig.modResults.language !== 'groovy') {
      throw new Error(
        `withAndroidReleaseSigning only supports Groovy build.gradle (received language "${modConfig.modResults.language}").`,
      );
    }
    modConfig.modResults.contents = applyAndroidReleaseSigning(
      modConfig.modResults.contents,
    );
    return modConfig;
  });
}

Object.assign(withAndroidReleaseSigning, {
  SIGNING_PROPERTIES_ENV,
  REQUIRE_RELEASE_SIGNING_ENV,
  LOADER_START_MARKER,
  LOADER_END_MARKER,
  CONFIG_START_MARKER,
  CONFIG_END_MARKER,
  BUILD_TYPE_START_MARKER,
  BUILD_TYPE_END_MARKER,
  applyAndroidReleaseSigning,
});

module.exports = withAndroidReleaseSigning;
