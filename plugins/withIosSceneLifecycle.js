const {withAppDelegate, withInfoPlist} = require('expo/config-plugins');

/**
 * Adds iOS UIScene / UIWindowSceneDelegate lifecycle support required by iOS 27+ SDKs
 * while remaining backwards compatible down to iOS 13+.
 */
function withIosSceneManifest(config) {
  return withInfoPlist(config, modConfig => {
    modConfig.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          {
            UISceneConfigurationName: 'Default Configuration',
            UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate',
          },
        ],
      },
    };
    return modConfig;
  });
}

function withIosSceneDelegate(config) {
  return withAppDelegate(config, modConfig => {
    let contents = modConfig.modResults.contents;
    if (contents.includes('class SceneDelegate')) {
      return modConfig;
    }

    contents = contents.replace(
      /var reactNativeFactory: RCTReactNativeFactory\?\s*\n/,
      'var reactNativeFactory: RCTReactNativeFactory?\n  var launchOptions: [UIApplication.LaunchOptionsKey: Any]?\n',
    );

    contents = contents.replace(
      /reactNativeDelegate = delegate\s*\n\s*reactNativeFactory = factory\s*\n[\s\S]*?#endif\s*\n\s*return super\.application\(application, didFinishLaunchingWithOptions: launchOptions\)/,
      `reactNativeDelegate = delegate
    reactNativeFactory = factory
    self.launchOptions = launchOptions

    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  public func application(
    _ application: UIApplication,
    configurationForConnecting connectingSceneSession: UISceneSession,
    options: UIScene.ConnectionOptions
  ) -> UISceneConfiguration {
    let config = UISceneConfiguration(
      name: "Default Configuration",
      sessionRole: connectingSceneSession.role
    )
    config.delegateClass = SceneDelegate.self
    return config`,
    );

    const sceneDelegateCode = `
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene,
          let appDelegate = UIApplication.shared.delegate as? AppDelegate,
          let factory = appDelegate.reactNativeFactory else {
      return
    }

    let win = UIWindow(windowScene: windowScene)
    self.window = win
    appDelegate.window = win
    factory.startReactNative(
      withModuleName: "main",
      in: win,
      launchOptions: appDelegate.launchOptions
    )

    if let urlContext = connectionOptions.urlContexts.first {
      _ = appDelegate.application(
        UIApplication.shared,
        open: urlContext.url,
        options: [:]
      )
    }
    if let activity = connectionOptions.userActivities.first {
      _ = appDelegate.application(
        UIApplication.shared,
        continue: activity,
        restorationHandler: { _ in }
      )
    }
  }

  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    guard let appDelegate = UIApplication.shared.delegate as? AppDelegate else { return }
    for context in URLContexts {
      _ = appDelegate.application(UIApplication.shared, open: context.url, options: [:])
    }
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    guard let appDelegate = UIApplication.shared.delegate as? AppDelegate else { return }
    _ = appDelegate.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
  }
}
`;

    contents = contents.replace(
      /\nclass ReactNativeDelegate:/,
      `${sceneDelegateCode}\nclass ReactNativeDelegate:`,
    );

    modConfig.modResults.contents = contents;
    return modConfig;
  });
}

module.exports = function withIosSceneLifecycle(config) {
  return withIosSceneDelegate(withIosSceneManifest(config));
};
