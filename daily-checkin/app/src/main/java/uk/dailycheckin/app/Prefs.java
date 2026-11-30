package uk.dailycheckin.app;

import android.content.Context;
import android.content.SharedPreferences;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

public class Prefs {
    private final SharedPreferences p;
    public Prefs(Context c) { p = c.getSharedPreferences("settings", Context.MODE_PRIVATE); }

    public int doseMinutes() { return p.getInt("doseMin", 9 * 60); }          // minutes after midnight
    public void setDoseMinutes(int m) { p.edit().putInt("doseMin", m).apply(); }

    public int remindAfter() { return p.getInt("remindAfter", 60); }           // minutes
    public void setRemindAfter(int m) { p.edit().putInt("remindAfter", m).apply(); }

    public boolean checkinsOn() { return p.getBoolean("checkinsOn", true); }
    public void setCheckinsOn(boolean b) { p.edit().putBoolean("checkinsOn", b).apply(); }

    public String label() { return p.getString("label", "medication"); }
    public void setLabel(String s) { p.edit().putString("label", s).apply(); }

    public long nextReminder() { return p.getLong("nextReminder", 0); }
    public void setNextReminder(long t) { p.edit().putLong("nextReminder", t).apply(); }

    /** Check-in times as minutes after midnight, sorted. */
    public List<Integer> checkins() {
        String s = p.getString("checkins", "720,960,1200"); // 12:00, 16:00, 20:00
        List<Integer> out = new ArrayList<>();
        for (String x : s.split(",")) {
            try { int v = Integer.parseInt(x.trim()); if (v >= 0 && v < 1440 && !out.contains(v)) out.add(v); } catch (Exception ignored) { }
        }
        Collections.sort(out);
        return out;
    }
    public void setCheckins(List<Integer> list) {
        StringBuilder b = new StringBuilder();
        for (int v : list) { if (b.length() > 0) b.append(','); b.append(v); }
        p.edit().putString("checkins", b.toString()).apply();
    }

    public static String hm(int minutes) { return String.format(java.util.Locale.UK, "%02d:%02d", minutes / 60, minutes % 60); }
}
