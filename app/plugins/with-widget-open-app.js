// Android widgets from expo-widgets have no links: a tapped button only sends its "target" to the widget's
// receiver. This replaces each generated <Name>Provider.kt with one that opens the app when the target is
// "open:<path>" (scheme:///<path>, e.g. servant:///chat/<id>) and leaves every other target to expo-widgets.
// Dangerous mods run newest-first, so this plugin sits BEFORE "expo-widgets" in app.json to run after it.
const fs = require("fs");
const path = require("path");
const { withDangerousMod, AndroidConfig } = require("expo/config-plugins");

function providerSource(pkg, widget, scheme) {
  return `package ${pkg}

import android.content.Context
import android.content.Intent
import android.net.Uri
import expo.modules.widgets.ExpoWidgetsAppWidgetProvider

class ${widget}Provider : ExpoWidgetsAppWidgetProvider(${JSON.stringify(widget)}) {
  override fun onReceive(context: Context, intent: Intent) {
    val target = intent.getStringExtra("expo.modules.widgets.extra.TARGET")
    if (intent.action == "expo.modules.widgets.ACTION_WIDGET_INTERACTION" && target != null && target.startsWith("open:")) {
      val open = Intent(Intent.ACTION_VIEW, Uri.parse(${JSON.stringify(`${scheme}:///`)} + target.removePrefix("open:")))
        .setPackage(context.packageName)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      try { context.startActivity(open) } catch (_: Exception) {}
      return
    }
    super.onReceive(context, intent)
  }
}
`;
}

function widgetNames(config) {
  const entry = (config.plugins || []).find(p => Array.isArray(p) && p[0] === "expo-widgets");
  const opts = entry?.[1] || {};
  if (!opts.enableAndroid) return [];
  return (opts.widgets || []).filter(w => w.android !== null).map(w => w.name);
}

const withWidgetOpenApp = config => withDangerousMod(config, ["android", async cfg => {
  const pkg = AndroidConfig.Package.getPackage(cfg);
  const scheme = Array.isArray(cfg.scheme) ? cfg.scheme[0] : cfg.scheme;
  if (!pkg || !scheme) return cfg;
  const dir = path.join(cfg.modRequest.platformProjectRoot, "app/src/main/java", ...pkg.split("."));
  for (const name of widgetNames(cfg)) {
    const file = path.join(dir, `${name}Provider.kt`);
    if (fs.existsSync(file)) fs.writeFileSync(file, providerSource(pkg, name, scheme));
  }
  return cfg;
}]);

module.exports = withWidgetOpenApp;
module.exports.providerSource = providerSource;
module.exports.widgetNames = widgetNames;
