import UIKit
import Capacitor

/**
 Bridge view controller that registers the app's own (non-npm) plugins.

 Capacitor auto-registers the plugins listed in `capacitor.config.json`, which
 only contains npm packages.  `DigitalInkPlugin` lives inside the app target,
 so it is registered here explicitly.
 */
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(DigitalInkPlugin())
    }
}
