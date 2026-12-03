// Android widgets from expo-widgets have no links: a tapped button only sends its "target" to the widget's
// receiver. This replaces each generated <Name>Provider.kt with one that opens the app when the target is
// "open:<path>" (scheme:///<path>, e.g. servant:///chat/<id>) and leaves every other target to expo-widgets.
// The widget is drawn with fixed colors, so the provider also redraws it (expo-widgets' refresh, which reads the
// light/dark mode again) when the mode changes while its process lives, and the widget info asks for an update every 30 minutes (Android's shortest) to catch a change made
// while it was not running. The widget picker gets a preview layout (res/layout/<name>_preview.xml) in place of the
// app icon. Dangerous mods run newest-first, so this plugin sits BEFORE "expo-widgets" in app.json to run after it.
const fs = require("fs");
const path = require("path");
const { withDangerousMod, AndroidConfig } = require("expo/config-plugins");

function providerSource(pkg, widget, scheme) {
  return `package ${pkg}

import android.appwidget.AppWidgetManager
import android.content.ComponentCallbacks
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import androidx.glance.appwidget.AppWidgetId
import expo.modules.widgets.ExpoWidgetsAppWidgetProvider
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

class ${widget}Provider : ExpoWidgetsAppWidgetProvider(${JSON.stringify(widget)}) {
  override fun onReceive(context: Context, intent: Intent) {
    watchNightMode(context.applicationContext)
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

  // Glance only redraws a running session on an update; refresh evaluates the layout again with today's light/dark mode.
  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    super.onUpdate(context, appWidgetManager, appWidgetIds)
    redraw(context.applicationContext, appWidgetIds)
  }

  companion object {
    private var nightMode: Int? = null
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    private fun redraw(app: Context, ids: IntArray) {
      val widget = ${widget}Provider().glanceAppWidget
      scope.launch { ids.forEach { try { widget.refresh(app, AppWidgetId(it)) } catch (_: Exception) {} } }
    }

    // Redraw when light/dark mode changes, for as long as this process lives.
    private fun watchNightMode(app: Context) {
      if (nightMode != null) return
      nightMode = app.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
      app.registerComponentCallbacks(object : ComponentCallbacks {
        override fun onConfigurationChanged(config: Configuration) {
          val mode = config.uiMode and Configuration.UI_MODE_NIGHT_MASK
          if (mode == nightMode) return
          nightMode = mode
          redraw(app, AppWidgetManager.getInstance(app).getAppWidgetIds(ComponentName(app, ${widget}Provider::class.java)))
        }
        @Deprecated("Required by ComponentCallbacks")
        override fun onLowMemory() {}
      })
    }
  }
}
`;
}

// expo-widgets' resource name for a widget (AgentsWidget -> agents_widget).
function resourceName(widget) {
  const name = widget.replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2").replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9_]/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "").toLowerCase();
  return /^[a-z]/.test(name) ? name : `widget_${name}`;
}

// Redraw every 30 minutes and show the preview layout in the widget picker (Android 12 and later).
function widgetInfo(xml, widget) {
  return xml
    .replace(/android:updatePeriodMillis="\d+"/, 'android:updatePeriodMillis="1800000"')
    .replace(/\s*android:previewLayout="[^"]*"/, "")
    .replace("<appwidget-provider ", `<appwidget-provider android:previewLayout="@layout/${resourceName(widget)}_preview" `)
    .replace(/<appwidget-provider android:previewLayout="([^"]*)" xmlns:android="([^"]*)"/, '<appwidget-provider xmlns:android="$2"\n  android:previewLayout="$1"');
}

// What the widget picker shows: a still example in the widget's own layout and colors (light and dark).
const COLORS = {
  light: { surface: "#FFFFFF", ink: "#1B1B1B", muted: "#5C5C5C" },
  dark: { surface: "#1C1C1E", ink: "#FFFFFF", muted: "#AEAEB2" },
};
const ACCENT = "#0071BC";
const PREVIEW_ROWS = [
  { title: "Plan a two-day trip to Kyoto", line: "Searching the web", working: true },
  { title: "Draft the team update", line: "Replied", working: false },
];

function colorsXml(c) {
  return `<?xml version="1.0" encoding="utf-8"?>
<resources>
  <color name="servant_widget_surface">${c.surface}</color>
  <color name="servant_widget_ink">${c.ink}</color>
  <color name="servant_widget_muted">${c.muted}</color>
  <color name="servant_widget_accent">${ACCENT}</color>
</resources>
`;
}

function previewLayout() {
  const row = r => `
  <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content" android:orientation="horizontal"
    android:gravity="center_vertical" android:layout_marginBottom="6dp">
    <TextView android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="●" android:textSize="9sp"
      android:textColor="@color/${r.working ? "servant_widget_accent" : "servant_widget_muted"}" android:layout_marginEnd="10dp" />
    <LinearLayout android:layout_width="match_parent" android:layout_height="wrap_content" android:orientation="vertical">
      <TextView android:layout_width="match_parent" android:layout_height="wrap_content" android:text="${r.title}"
        android:textSize="14sp" android:maxLines="1" android:ellipsize="end" android:textColor="@color/servant_widget_ink" />
      <TextView android:layout_width="match_parent" android:layout_height="wrap_content" android:text="${r.line}"
        android:textSize="12sp" android:maxLines="1" android:textColor="@color/${r.working ? "servant_widget_accent" : "servant_widget_muted"}" />
    </LinearLayout>
  </LinearLayout>`;
  return `<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
  android:layout_width="match_parent" android:layout_height="match_parent" android:orientation="vertical"
  android:padding="16dp" android:background="@drawable/servant_widget_preview_background">
  <TextView android:layout_width="match_parent" android:layout_height="wrap_content" android:text="One agent working"
    android:textSize="16sp" android:textStyle="bold" android:textColor="@color/servant_widget_ink" android:layout_marginBottom="12dp" />${PREVIEW_ROWS.map(row).join("")}
</LinearLayout>
`;
}

const PREVIEW_BACKGROUND = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
  <solid android:color="@color/servant_widget_surface" />
  <corners android:radius="20dp" />
</shape>
`;

function writeFile(file, contents) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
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
  const main = path.join(cfg.modRequest.platformProjectRoot, "app/src/main");
  const dir = path.join(main, "java", ...pkg.split("."));
  const names = widgetNames(cfg);
  for (const name of names) {
    const file = path.join(dir, `${name}Provider.kt`);
    if (fs.existsSync(file)) fs.writeFileSync(file, providerSource(pkg, name, scheme));
    const info = path.join(main, "res/xml", `${resourceName(name)}_info.xml`);
    if (!fs.existsSync(info)) continue;
    fs.writeFileSync(info, widgetInfo(fs.readFileSync(info, "utf8"), name));
    writeFile(path.join(main, "res/layout", `${resourceName(name)}_preview.xml`), previewLayout());
  }
  if (names.length) {
    writeFile(path.join(main, "res/values/servant_widget_colors.xml"), colorsXml(COLORS.light));
    writeFile(path.join(main, "res/values-night/servant_widget_colors.xml"), colorsXml(COLORS.dark));
    writeFile(path.join(main, "res/drawable/servant_widget_preview_background.xml"), PREVIEW_BACKGROUND);
  }
  return cfg;
}]);

module.exports = withWidgetOpenApp;
module.exports.providerSource = providerSource;
module.exports.widgetNames = widgetNames;
module.exports.widgetInfo = widgetInfo;
module.exports.previewLayout = previewLayout;
