package uk.dailycheckin.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.NotificationManager;
import android.app.TimePickerDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

import java.lang.ref.WeakReference;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.List;
import java.util.Locale;

public class MainActivity extends Activity {
    private static WeakReference<MainActivity> current = new WeakReference<>(null);
    public static void refreshIfOpen() {
        MainActivity a = current.get();
        if (a != null) a.runOnUiThread(a::render);
    }

    // palette
    int BG, INK, MUTED, PANEL, LINE;
    static final int INDIGO = Color.parseColor("#2C2970"), CORAL = Color.parseColor("#FF6F57");
    static final int[] MOOD = {0, Color.parseColor("#5C6098"), Color.parseColor("#A99BE0"), Color.parseColor("#FFC24D")};

    Db db; Prefs prefs;
    LinearLayout content; TextView dateLine; TextView[] tabs = new TextView[3];
    int tab = 0;
    int selectedMood = 0; String draftNote = "";

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        db = Db.get(this); prefs = new Prefs(this);
        boolean dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        BG = Color.parseColor(dark ? "#13122A" : "#F5F4FA");
        INK = Color.parseColor(dark ? "#ECEBF8" : "#1D1B3A");
        MUTED = Color.parseColor(dark ? "#A8A6C9" : "#5F5D82");
        PANEL = Color.parseColor(dark ? "#1E1C3B" : "#FFFFFF");
        LINE = Color.parseColor(dark ? "#35325E" : "#E2E0EF");
        getWindow().setNavigationBarColor(BG);

        Notifs.createChannels(this);
        Scheduler.scheduleAll(this);
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(BG);

        LinearLayout head = new LinearLayout(this);
        head.setOrientation(LinearLayout.VERTICAL);
        head.setBackgroundColor(INDIGO);
        head.setPadding(dp(20), dp(18), dp(20), dp(14));
        TextView title = text("Daily check-in", 28, Color.WHITE, true);
        head.addView(title);
        dateLine = text("", 15, Color.parseColor("#C9C6F2"), false);
        head.addView(dateLine);

        LinearLayout tabRow = new LinearLayout(this);
        tabRow.setPadding(0, dp(14), 0, 0);
        String[] names = {"Today", "Report", "Settings"};
        for (int i = 0; i < 3; i++) {
            final int idx = i;
            TextView t = text(names[i], 15, Color.WHITE, true);
            t.setGravity(Gravity.CENTER);
            t.setMinHeight(dp(44));
            t.setOnClickListener(v -> { tab = idx; render(); });
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
            lp.setMargins(i == 0 ? 0 : dp(4), 0, i == 2 ? 0 : dp(4), 0);
            tabRow.addView(t, lp);
            tabs[i] = t;
        }
        head.addView(tabRow);
        root.addView(head);

        ScrollView sv = new ScrollView(this);
        sv.setFillViewport(true);
        content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(16), dp(16), dp(16), dp(32));
        sv.addView(content);
        root.addView(sv, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        setContentView(root);
    }

    @Override protected void onResume() { super.onResume(); current = new WeakReference<>(this); render(); }
    @Override protected void onPause() { super.onPause(); current = new WeakReference<>(null); }

    void render() {
        dateLine.setText(new SimpleDateFormat("EEEE d MMMM", Locale.UK).format(new Date()));
        for (int i = 0; i < 3; i++) {
            GradientDrawable g = new GradientDrawable();
            g.setCornerRadius(dp(22));
            g.setColor(i == tab ? Color.parseColor("#33FFFFFF") : Color.TRANSPARENT);
            tabs[i].setBackground(g);
            tabs[i].setAlpha(i == tab ? 1f : 0.7f);
        }
        content.removeAllViews();
        if (tab == 0) renderToday(); else if (tab == 1) renderReport(); else renderSettings();
    }

    // ================= TODAY =================
    void renderToday() {
        String today = Db.today();
        String[] dose = db.dose(today);
        boolean taken = dose != null && dose[0].equals("1");
        boolean notYet = dose != null && dose[0].equals("0");

        LinearLayout c = card();
        c.setGravity(Gravity.CENTER_HORIZONTAL);
        String lbl = prefs.label(); c.addView(heading(lbl.substring(0, 1).toUpperCase(Locale.UK) + lbl.substring(1)));
        TextView big = text("", 20, taken ? Color.WHITE : INK, true);
        big.setGravity(Gravity.CENTER);
        GradientDrawable circle = new GradientDrawable();
        circle.setShape(GradientDrawable.OVAL);
        if (taken) { circle.setColor(CORAL); big.setText("✓\nTaken" + (dose[1].isEmpty() ? "" : "\nat " + dose[1])); }
        else { circle.setColor(PANEL); circle.setStroke(dp(4), notYet ? CORAL : INDIGO); big.setText(notYet ? "Not yet\n\nTap once\nyou've taken it" : "Tap when\nyou've\ntaken it"); }
        big.setBackground(circle);
        LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(dp(180), dp(180));
        clp.setMargins(0, dp(8), 0, dp(12));
        c.addView(big, clp);
        big.setOnClickListener(v -> {
            if (db.takenOn(today)) return;
            db.setDose(today, Db.TAKEN, Db.nowTime());
            Scheduler.cancelReminder(this);
            Notifs.cancel(this, Notifs.ID_DOSE);
            render();
        });
        String sub;
        if (taken) sub = "Nice one. Tomorrow's question comes at " + Prefs.hm(prefs.doseMinutes()) + ".";
        else if (notYet && prefs.nextReminder() > System.currentTimeMillis())
            sub = "I'll ask again at " + new SimpleDateFormat("HH:mm", Locale.UK).format(new Date(prefs.nextReminder())) + ".";
        else sub = "Daily question at " + Prefs.hm(prefs.doseMinutes()) + ".";
        TextView s = text(sub, 14, MUTED, false); s.setGravity(Gravity.CENTER);
        c.addView(s);
        if (taken) {
            TextView undo = link("Undo — I haven't taken it");
            undo.setOnClickListener(v -> { db.clearDose(today); render(); });
            c.addView(undo);
        }
        content.addView(c, cardLp());

        // mood
        LinearLayout m = card();
        m.addView(heading("How's your day going?"));
        LinearLayout row = new LinearLayout(this);
        for (int i = 1; i <= 3; i++) {
            final int mood = i;
            TextView b = text(Db.MOOD_NAMES[i], 16, INK, true);
            b.setGravity(Gravity.CENTER); b.setMinHeight(dp(56));
            GradientDrawable g = new GradientDrawable(); g.setCornerRadius(dp(14));
            if (selectedMood == i) { g.setColor(MOOD[i]); b.setTextColor(i == 3 ? Color.parseColor("#1D1B3A") : Color.WHITE); }
            else { g.setColor(PANEL); g.setStroke(dp(2), LINE); }
            b.setBackground(g);
            b.setOnClickListener(v -> { selectedMood = selectedMood == mood ? 0 : mood; render(); });
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
            lp.setMargins(i == 1 ? 0 : dp(5), 0, i == 3 ? 0 : dp(5), 0);
            row.addView(b, lp);
        }
        m.addView(row);
        EditText note = new EditText(this);
        note.setHint("Add a note (optional)");
        note.setText(draftNote);
        note.setTextColor(INK); note.setHintTextColor(MUTED); note.setTextSize(16);
        note.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        note.setMinLines(2);
        note.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence a, int b1, int c1, int d1) { }
            public void onTextChanged(CharSequence a, int b1, int c1, int d1) { draftNote = a.toString(); }
            public void afterTextChanged(Editable e) { }
        });
        LinearLayout.LayoutParams nlp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        nlp.setMargins(0, dp(12), 0, dp(4));
        m.addView(note, nlp);
        Button log = primary("Log it");
        log.setOnClickListener(v -> {
            if (selectedMood == 0) { Toast.makeText(this, "Pick Rough, Okay or Good first", Toast.LENGTH_SHORT).show(); return; }
            db.addMood(today, Db.nowTime(), selectedMood, draftNote.trim(), "app");
            selectedMood = 0; draftNote = "";
            Notifs.cancel(this, Notifs.ID_CHECKIN);
            render();
        });
        m.addView(log);

        List<Db.Mood> list = db.moods(today);
        if (!list.isEmpty()) {
            TextView h = text("Today so far", 14, MUTED, true);
            h.setPadding(0, dp(16), 0, dp(4));
            m.addView(h);
            for (Db.Mood x : list) m.addView(moodRow(x, true));
            TextView hint = text("Press and hold an entry to delete it.", 13, MUTED, false);
            hint.setPadding(0, dp(6), 0, 0);
            m.addView(hint);
        }
        content.addView(m, cardLp());
    }

    View moodRow(Db.Mood x, boolean deletable) {
        LinearLayout r = new LinearLayout(this);
        r.setGravity(Gravity.CENTER_VERTICAL);
        r.setPadding(0, dp(8), 0, dp(8));
        View dot = new View(this);
        GradientDrawable g = new GradientDrawable(); g.setShape(GradientDrawable.OVAL); g.setColor(MOOD[x.mood]);
        dot.setBackground(g);
        r.addView(dot, new LinearLayout.LayoutParams(dp(12), dp(12)));
        TextView t = text(x.time + "  " + Db.MOOD_NAMES[x.mood] + (x.note.isEmpty() ? "" : " — " + x.note), 15, INK, false);
        t.setPadding(dp(10), 0, 0, 0);
        r.addView(t, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        if (deletable) r.setOnLongClickListener(v -> {
            new AlertDialog.Builder(this).setMessage("Delete this entry?")
                    .setPositiveButton("Delete", (d, w) -> { db.deleteMood(x.id); render(); })
                    .setNegativeButton("Cancel", null).show();
            return true;
        });
        return r;
    }

    // ================= REPORT =================
    void renderReport() {
        List<Db.Day> days = db.lastDays(30);
        int taken7 = 0, taken30 = 0; int[] counts = new int[4]; float sum = 0; int n = 0;
        for (int i = 0; i < days.size(); i++) {
            Db.Day d = days.get(i);
            if (d.dose == Db.TAKEN) { taken30++; if (i >= days.size() - 7) taken7++; }
            for (Db.Mood m : d.moods) { counts[m.mood]++; sum += m.mood; n++; }
        }
        LinearLayout grid = new LinearLayout(this);
        grid.setOrientation(LinearLayout.VERTICAL);
        LinearLayout r1 = new LinearLayout(this), r2 = new LinearLayout(this);
        r1.addView(stat(String.valueOf(db.streak()), "day streak"), statLp(true));
        r1.addView(stat(taken7 + "/7", "doses this week"), statLp(false));
        r2.addView(stat(taken30 + "/30", "doses, 30 days"), statLp(true));
        r2.addView(stat(n == 0 ? "–" : Db.MOOD_NAMES[Math.round(sum / n)], "usual mood, 30 days"), statLp(false));
        grid.addView(r1);
        LinearLayout.LayoutParams g2 = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        g2.setMargins(0, dp(10), 0, 0);
        grid.addView(r2, g2);
        content.addView(grid, cardLp());

        LinearLayout ch = card();
        ch.addView(heading("Last 30 days"));
        ChartView cv = new ChartView(this);
        cv.line = LINE; cv.muted = MUTED; cv.coral = CORAL; cv.moodColors = MOOD;
        cv.setDays(days);
        ch.addView(cv);
        TextView leg = text("Bars: average mood that day (taller = better). Dots: coral = dose taken, hollow = not taken or not answered.", 13, MUTED, false);
        leg.setPadding(0, dp(8), 0, 0);
        ch.addView(leg);
        content.addView(ch, cardLp());

        LinearLayout mb = card();
        mb.addView(heading("Check-ins, last 30 days"));
        int max = Math.max(1, Math.max(counts[1], Math.max(counts[2], counts[3])));
        for (int i = 3; i >= 1; i--) {
            LinearLayout r = new LinearLayout(this);
            r.setGravity(Gravity.CENTER_VERTICAL); r.setPadding(0, dp(5), 0, dp(5));
            TextView l = text(Db.MOOD_NAMES[i], 15, INK, false);
            r.addView(l, new LinearLayout.LayoutParams(dp(64), ViewGroup.LayoutParams.WRAP_CONTENT));
            LinearLayout track = new LinearLayout(this);
            View bar = new View(this);
            GradientDrawable g = new GradientDrawable(); g.setCornerRadius(dp(6)); g.setColor(MOOD[i]);
            bar.setBackground(g);
            track.setWeightSum(max);
            track.addView(bar, new LinearLayout.LayoutParams(0, dp(16), Math.max(counts[i], 0.02f * max)));
            r.addView(track, new LinearLayout.LayoutParams(0, dp(16), 1));
            TextView cnt = text(String.valueOf(counts[i]), 15, INK, true);
            cnt.setGravity(Gravity.END);
            r.addView(cnt, new LinearLayout.LayoutParams(dp(40), ViewGroup.LayoutParams.WRAP_CONTENT));
            mb.addView(r);
        }
        content.addView(mb, cardLp());

        LinearLayout hc = card();
        hc.addView(heading("History"));
        TextView hint = text("Tap a day to change its dose answer or add a check-in.", 13, MUTED, false);
        hint.setPadding(0, 0, 0, dp(6));
        hc.addView(hint);
        SimpleDateFormat f = new SimpleDateFormat("EEE d MMM", Locale.UK);
        List<Db.Day> rev = new ArrayList<>(days); Collections.reverse(rev);
        for (Db.Day d : rev) {
            LinearLayout r = new LinearLayout(this);
            r.setOrientation(LinearLayout.VERTICAL);
            r.setPadding(0, dp(10), 0, dp(10));
            LinearLayout top = new LinearLayout(this);
            TextView dt = text(f.format(Db.parse(d.date).getTime()), 15, INK, true);
            top.addView(dt, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
            String ds = d.dose == Db.TAKEN ? "Taken" + (d.doseTime.isEmpty() ? "" : " " + d.doseTime) : d.dose == Db.NOT_YET ? "Not taken" : "No answer";
            top.addView(text(ds, 14, d.dose == Db.TAKEN ? CORAL : MUTED, true));
            r.addView(top);
            if (!d.moods.isEmpty()) {
                StringBuilder sb = new StringBuilder();
                for (Db.Mood mm : d.moods) {
                    if (sb.length() > 0) sb.append(" · ");
                    sb.append(mm.time).append(' ').append(Db.MOOD_NAMES[mm.mood]);
                    if (!mm.note.isEmpty()) sb.append(" — ").append(mm.note);
                }
                r.addView(text(sb.toString(), 14, MUTED, false));
            }
            r.setOnClickListener(v -> editDay(d.date));
            hc.addView(r);
            View sep = new View(this); sep.setBackgroundColor(LINE);
            hc.addView(sep, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)));
        }
        content.addView(hc, cardLp());

        Button share = primary("Share 30-day summary");
        share.setOnClickListener(v -> shareSummary(days));
        content.addView(share);
        TextView note = text("Opens your phone's share menu, so you choose where it goes (e.g. a message to your GP). Nothing is sent otherwise.", 13, MUTED, false);
        note.setPadding(0, dp(8), 0, 0);
        content.addView(note);
    }

    void editDay(String date) {
        String label = new SimpleDateFormat("EEEE d MMMM", Locale.UK).format(Db.parse(date).getTime());
        String[] opts = {"Mark dose as taken", "Mark dose as not taken", "Clear dose answer", "Add a check-in: Good", "Add a check-in: Okay", "Add a check-in: Rough"};
        new AlertDialog.Builder(this).setTitle(label).setItems(opts, (d, w) -> {
            switch (w) {
                case 0: db.setDose(date, Db.TAKEN, ""); if (date.equals(Db.today())) { Scheduler.cancelReminder(this); Notifs.cancel(this, Notifs.ID_DOSE); } break;
                case 1: db.setDose(date, Db.NOT_YET, ""); break;
                case 2: db.clearDose(date); break;
                case 3: db.addMood(date, "--:--", Db.GOOD, "", "app"); break;
                case 4: db.addMood(date, "--:--", Db.OKAY, "", "app"); break;
                case 5: db.addMood(date, "--:--", Db.ROUGH, "", "app"); break;
            }
            render();
        }).setNegativeButton("Cancel", null).show();
    }

    void shareSummary(List<Db.Day> days) {
        SimpleDateFormat f = new SimpleDateFormat("EEE d MMM", Locale.UK);
        int taken = 0; StringBuilder lines = new StringBuilder();
        for (Db.Day d : days) {
            if (d.dose == Db.TAKEN) taken++;
            if (d.dose == -1 && d.moods.isEmpty()) continue;
            lines.append(f.format(Db.parse(d.date).getTime())).append(": ");
            lines.append(d.dose == Db.TAKEN ? "taken" + (d.doseTime.isEmpty() ? "" : " at " + d.doseTime) : d.dose == Db.NOT_YET ? "not taken" : "no answer");
            for (Db.Mood m : d.moods) {
                lines.append("; ").append(Db.MOOD_NAMES[m.mood].toLowerCase(Locale.UK));
                if (!m.note.isEmpty()) lines.append(" (").append(m.note).append(')');
            }
            lines.append('\n');
        }
        String text = "Medication log (" + prefs.label() + "), last 30 days\nDoses taken: " + taken + " of 30 days\n\n" + (lines.length() == 0 ? "No entries yet." : lines.toString());
        Intent i = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text);
        startActivity(Intent.createChooser(i, "Share summary"));
    }

    // ================= SETTINGS =================
    void renderSettings() {
        LinearLayout d = card();
        d.addView(heading("Dose question"));
        d.addView(settingRow("Ask each day at", Prefs.hm(prefs.doseMinutes()), v -> {
            int cur = prefs.doseMinutes();
            new TimePickerDialog(this, (tp, h, mi) -> { prefs.setDoseMinutes(h * 60 + mi); Scheduler.scheduleDose(this); render(); }, cur / 60, cur % 60, true).show();
        }));
        d.addView(settingRow("If you answer No, ask again after", prefs.remindAfter() + " min", v -> {
            final int[] vals = {15, 30, 45, 60, 90, 120};
            String[] labels = new String[vals.length]; int sel = 3;
            for (int i = 0; i < vals.length; i++) { labels[i] = vals[i] + " minutes"; if (vals[i] == prefs.remindAfter()) sel = i; }
            new AlertDialog.Builder(this).setTitle("Ask again after").setSingleChoiceItems(labels, sel, (dlg, w) -> {
                prefs.setRemindAfter(vals[w]); dlg.dismiss(); render();
            }).show();
        }));
        TextView nl = text("Medication name (shown in the question)", 14, MUTED, false);
        nl.setPadding(0, dp(12), 0, 0);
        d.addView(nl);
        EditText name = new EditText(this);
        name.setText(prefs.label()); name.setTextColor(INK); name.setTextSize(16); name.setSingleLine(true);
        name.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence a, int b1, int c1, int d1) { }
            public void onTextChanged(CharSequence a, int b1, int c1, int d1) { }
            public void afterTextChanged(Editable e) { String s = e.toString().trim(); prefs.setLabel(s.isEmpty() ? "medication" : s); }
        });
        d.addView(name);
        content.addView(d, cardLp());

        LinearLayout c = card();
        c.addView(heading("Day check-ins"));
        LinearLayout sw = new LinearLayout(this);
        sw.setGravity(Gravity.CENTER_VERTICAL);
        sw.addView(text("Ask how my day is going", 16, INK, false), new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        Switch s = new Switch(this);
        s.setChecked(prefs.checkinsOn());
        s.setOnCheckedChangeListener((b, on) -> { prefs.setCheckinsOn(on); Scheduler.scheduleCheckins(this); render(); });
        sw.addView(s);
        sw.setMinimumHeight(dp(48));
        c.addView(sw);
        if (prefs.checkinsOn()) {
            List<Integer> times = prefs.checkins();
            for (int i = 0; i < times.size(); i++) {
                final int idx = i; final int t = times.get(i);
                LinearLayout r = new LinearLayout(this);
                r.setGravity(Gravity.CENTER_VERTICAL); r.setMinimumHeight(dp(48));
                TextView tv = text(Prefs.hm(t), 18, INK, true);
                r.addView(tv, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
                TextView ch = link("Change");
                ch.setOnClickListener(v -> new TimePickerDialog(this, (tp, h, mi) -> {
                    List<Integer> l = prefs.checkins(); l.set(idx, h * 60 + mi); prefs.setCheckins(l);
                    Scheduler.scheduleCheckins(this); render();
                }, t / 60, t % 60, true).show());
                r.addView(ch);
                TextView rm = link("Remove");
                rm.setPadding(dp(16), 0, 0, 0);
                rm.setOnClickListener(v -> { List<Integer> l = prefs.checkins(); l.remove(idx); prefs.setCheckins(l); Scheduler.scheduleCheckins(this); render(); });
                r.addView(rm);
                c.addView(r);
            }
            if (times.size() < Scheduler.MAX_CHECKINS) {
                TextView add = link("+ Add a time");
                add.setOnClickListener(v -> new TimePickerDialog(this, (tp, h, mi) -> {
                    List<Integer> l = prefs.checkins(); l.add(h * 60 + mi); prefs.setCheckins(l);
                    Scheduler.scheduleCheckins(this); render();
                }, 18, 0, true).show());
                c.addView(add);
            }
        }
        content.addView(c, cardLp());

        LinearLayout t = card();
        t.addView(heading("Notifications"));
        NotificationManager nm = getSystemService(NotificationManager.class);
        boolean on = nm.areNotificationsEnabled();
        t.addView(text(on ? "Notifications are on." : "Notifications are off, so the questions can't appear.", 15, on ? INK : CORAL, !on));
        Button test1 = secondary("Test the dose question");
        test1.setOnClickListener(v -> Notifs.showDose(this, false));
        t.addView(test1);
        Button test2 = secondary("Test a day check-in");
        test2.setOnClickListener(v -> Notifs.showCheckin(this));
        t.addView(test2);
        Button ns = secondary("Notification settings");
        ns.setOnClickListener(v -> startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName())));
        t.addView(ns);
        TextView bat = text("If questions arrive late or not at all, open App info → Battery and choose Unrestricted. Some phones (Samsung, Xiaomi, OnePlus) put apps to sleep otherwise.", 13, MUTED, false);
        bat.setPadding(0, dp(10), 0, 0);
        t.addView(bat);
        Button info = secondary("Open App info");
        info.setOnClickListener(v -> startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()))));
        t.addView(info);
        content.addView(t, cardLp());

        TextView priv = text("Everything stays on this phone. The app has no internet permission and isn't backed up anywhere. Uninstalling it deletes your history.", 13, MUTED, false);
        content.addView(priv);
    }

    // ================= helpers =================
    int dp(float v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    TextView text(String s, float sp, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s); t.setTextSize(sp); t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        t.setLineSpacing(0, 1.15f);
        return t;
    }
    TextView heading(String s) {
        TextView t = text(s, 19, INK, true);
        t.setPadding(0, 0, 0, dp(10));
        return t;
    }
    TextView link(String s) {
        TextView t = text(s, 15, CORAL, true);
        t.setMinHeight(dp(44)); t.setGravity(Gravity.CENTER_VERTICAL);
        return t;
    }
    LinearLayout card() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setPadding(dp(18), dp(16), dp(18), dp(16));
        GradientDrawable g = new GradientDrawable();
        g.setColor(PANEL); g.setCornerRadius(dp(18)); g.setStroke(dp(1), LINE);
        l.setBackground(g);
        return l;
    }
    LinearLayout.LayoutParams cardLp() {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMargins(0, 0, 0, dp(14));
        return lp;
    }
    Button primary(String s) {
        Button b = new Button(this);
        b.setText(s); b.setAllCaps(false); b.setTextColor(Color.WHITE); b.setTextSize(16);
        GradientDrawable g = new GradientDrawable(); g.setColor(INDIGO); g.setCornerRadius(dp(14));
        b.setBackground(g); b.setMinHeight(dp(50)); b.setStateListAnimator(null);
        return b;
    }
    Button secondary(String s) {
        Button b = new Button(this);
        b.setText(s); b.setAllCaps(false); b.setTextColor(INK); b.setTextSize(15);
        GradientDrawable g = new GradientDrawable(); g.setColor(PANEL); g.setStroke(dp(1), LINE); g.setCornerRadius(dp(12));
        b.setBackground(g); b.setMinHeight(dp(46)); b.setStateListAnimator(null);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.setMargins(0, dp(8), 0, 0);
        b.setLayoutParams(lp);
        return b;
    }
    View settingRow(String label, String value, View.OnClickListener click) {
        LinearLayout r = new LinearLayout(this);
        r.setGravity(Gravity.CENTER_VERTICAL); r.setMinimumHeight(dp(52));
        r.addView(text(label, 16, INK, false), new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        r.addView(text(value, 16, CORAL, true));
        r.setOnClickListener(click);
        return r;
    }
    View stat(String big, String small) {
        LinearLayout l = card();
        l.addView(text(big, 28, INK, true));
        l.addView(text(small, 13, MUTED, false));
        return l;
    }
    LinearLayout.LayoutParams statLp(boolean left) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
        lp.setMargins(left ? 0 : dp(5), 0, left ? dp(5) : 0, 0);
        return lp;
    }
}
