// Diagnostic only (EXPO_PUBLIC_DIAG=1): records any start-up crash to a file and shows it
// on the next launch in a separate screen (own process), with a Share button.
const fs = require('fs');
const path = require('path');
const { withDangerousMod, withAndroidManifest } = require('expo/config-plugins');

const PROVIDER = `package PKG;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import java.io.File;
import java.io.FileWriter;
import java.io.PrintWriter;

public class CrashCatcherProvider extends ContentProvider {
  @Override
  public boolean onCreate() {
    final Context ctx = getContext();
    if (ctx == null) return true;
    final File f = new File(ctx.getFilesDir(), "last_crash.txt");
    if (f.exists() && f.length() > 0) {
      try {
        Intent i = new Intent(ctx, CrashReportActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        ctx.startActivity(i);
      } catch (Throwable ignored) { }
    }
    final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
    Thread.setDefaultUncaughtExceptionHandler(new Thread.UncaughtExceptionHandler() {
      @Override
      public void uncaughtException(Thread t, Throwable e) {
        try {
          PrintWriter w = new PrintWriter(new FileWriter(f));
          w.println("Lucky Picks crash on thread " + t.getName());
          w.println("Android " + android.os.Build.VERSION.RELEASE + " (SDK " + android.os.Build.VERSION.SDK_INT + "), " + android.os.Build.MANUFACTURER + " " + android.os.Build.MODEL);
          w.println();
          e.printStackTrace(w);
          w.close();
        } catch (Throwable ignored) { }
        if (prev != null) prev.uncaughtException(t, e); else System.exit(2);
      }
    });
    return true;
  }
  @Override public Cursor query(Uri u, String[] p, String s, String[] a, String o) { return null; }
  @Override public String getType(Uri u) { return null; }
  @Override public Uri insert(Uri u, ContentValues v) { return null; }
  @Override public int delete(Uri u, String s, String[] a) { return 0; }
  @Override public int update(Uri u, ContentValues v, String s, String[] a) { return 0; }
}
`;

const ACTIVITY = `package PKG;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Typeface;
import android.os.Bundle;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileReader;

public class CrashReportActivity extends Activity {
  @Override
  protected void onCreate(Bundle b) {
    super.onCreate(b);
    final File f = new File(getFilesDir(), "last_crash.txt");
    StringBuilder sb = new StringBuilder();
    try {
      BufferedReader r = new BufferedReader(new FileReader(f));
      String line; int n = 0;
      while ((line = r.readLine()) != null && n++ < 400) sb.append(line).append('\\n');
      r.close();
    } catch (Throwable e) { sb.append("(no crash details found)"); }
    final String text = sb.toString();

    LinearLayout root = new LinearLayout(this);
    root.setOrientation(LinearLayout.VERTICAL);
    root.setPadding(32, 96, 32, 32);
    TextView title = new TextView(this);
    title.setText("Lucky Picks crashed - please tap Share and send this to the developer");
    title.setTextSize(17);
    title.setTypeface(Typeface.DEFAULT_BOLD);
    root.addView(title);
    LinearLayout row = new LinearLayout(this);
    Button share = new Button(this);
    share.setText("Share");
    share.setOnClickListener(v -> {
      Intent s = new Intent(Intent.ACTION_SEND);
      s.setType("text/plain");
      s.putExtra(Intent.EXTRA_SUBJECT, "Lucky Picks crash report");
      s.putExtra(Intent.EXTRA_TEXT, text);
      startActivity(Intent.createChooser(s, "Share crash report"));
    });
    Button clear = new Button(this);
    clear.setText("Clear & close");
    clear.setOnClickListener(v -> { f.delete(); finishAndRemoveTask(); });
    row.addView(share);
    row.addView(clear);
    root.addView(row);
    ScrollView sv = new ScrollView(this);
    TextView body = new TextView(this);
    body.setText(text);
    body.setTextSize(11);
    body.setTypeface(Typeface.MONOSPACE);
    body.setTextIsSelectable(true);
    sv.addView(body);
    root.addView(sv);
    setContentView(root);
  }
}
`;

module.exports = function withCrashCatcher(config) {
  const pkg = config.android && config.android.package;
  config = withDangerousMod(config, ['android', (c) => {
    const dir = path.join(c.modRequest.platformProjectRoot, 'app/src/main/java', ...pkg.split('.'));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'CrashCatcherProvider.java'), PROVIDER.replace('PKG', pkg));
    fs.writeFileSync(path.join(dir, 'CrashReportActivity.java'), ACTIVITY.replace('PKG', pkg));
    return c;
  }]);
  config = withAndroidManifest(config, (c) => {
    const app = c.modResults.manifest.application[0];
    app.provider = app.provider || [];
    app.provider.push({ $: {
      'android:name': '.CrashCatcherProvider',
      'android:authorities': `${pkg}.crashcatcher`,
      'android:exported': 'false',
      'android:initOrder': '2147483647',
    } });
    app.activity = app.activity || [];
    app.activity.push({ $: {
      'android:name': '.CrashReportActivity',
      'android:process': ':crashreport',
      'android:exported': 'false',
      'android:theme': '@android:style/Theme.Material.Light.NoActionBar',
    } });
    return c;
  });
  return config;
};
