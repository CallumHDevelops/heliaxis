package uk.dailycheckin.app;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/** All data lives in a private SQLite file on the phone. */
public class Db extends SQLiteOpenHelper {
    public static final int TAKEN = 1, NOT_YET = 0;
    public static final int ROUGH = 1, OKAY = 2, GOOD = 3;
    public static final String[] MOOD_NAMES = {"", "Rough", "Okay", "Good"};

    private static Db instance;
    public static synchronized Db get(Context c) {
        if (instance == null) instance = new Db(c.getApplicationContext());
        return instance;
    }
    private Db(Context c) { super(c, "checkin.db", null, 1); }

    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE doses (date TEXT PRIMARY KEY, status INTEGER NOT NULL, time TEXT, updated INTEGER)");
        db.execSQL("CREATE TABLE moods (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, time TEXT NOT NULL, mood INTEGER NOT NULL, note TEXT, source TEXT)");
        db.execSQL("CREATE INDEX moods_date ON moods(date)");
    }
    @Override public void onUpgrade(SQLiteDatabase db, int o, int n) { }

    // ---- dates ----
    public static String today() { return dateKey(Calendar.getInstance()); }
    public static String dateKey(Calendar c) {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.UK).format(c.getTime());
    }
    public static String nowTime() { return new SimpleDateFormat("HH:mm", Locale.UK).format(new Date()); }
    public static Calendar parse(String key) {
        Calendar c = Calendar.getInstance();
        try { c.setTime(new SimpleDateFormat("yyyy-MM-dd", Locale.UK).parse(key)); } catch (Exception ignored) { }
        return c;
    }
    public static String addDays(String key, int n) { Calendar c = parse(key); c.add(Calendar.DAY_OF_MONTH, n); return dateKey(c); }

    // ---- doses ----
    public void setDose(String date, int status, String time) {
        ContentValues v = new ContentValues();
        v.put("date", date); v.put("status", status); v.put("time", time);
        v.put("updated", System.currentTimeMillis());
        getWritableDatabase().insertWithOnConflict("doses", null, v, SQLiteDatabase.CONFLICT_REPLACE);
    }
    public void clearDose(String date) { getWritableDatabase().delete("doses", "date=?", new String[]{date}); }

    /** null = not answered, else {status, time} */
    public String[] dose(String date) {
        try (Cursor c = getReadableDatabase().rawQuery("SELECT status, time FROM doses WHERE date=?", new String[]{date})) {
            if (c.moveToFirst()) return new String[]{String.valueOf(c.getInt(0)), c.isNull(1) ? "" : c.getString(1)};
        }
        return null;
    }
    public boolean takenOn(String date) { String[] d = dose(date); return d != null && d[0].equals("1"); }

    // ---- moods ----
    public void addMood(String date, String time, int mood, String note, String source) {
        ContentValues v = new ContentValues();
        v.put("date", date); v.put("time", time); v.put("mood", mood);
        v.put("note", note); v.put("source", source);
        getWritableDatabase().insert("moods", null, v);
    }
    public void deleteMood(long id) { getWritableDatabase().delete("moods", "id=?", new String[]{String.valueOf(id)}); }

    public static class Mood { public long id; public String date, time, note; public int mood; }
    public List<Mood> moods(String date) {
        List<Mood> out = new ArrayList<>();
        try (Cursor c = getReadableDatabase().rawQuery("SELECT id, date, time, mood, note FROM moods WHERE date=? ORDER BY time", new String[]{date})) {
            while (c.moveToNext()) {
                Mood m = new Mood();
                m.id = c.getLong(0); m.date = c.getString(1); m.time = c.getString(2); m.mood = c.getInt(3);
                m.note = c.isNull(4) ? "" : c.getString(4);
                out.add(m);
            }
        }
        return out;
    }

    /** One day's summary for reports. */
    public static class Day {
        public String date; public int dose = -1; public String doseTime = "";
        public List<Mood> moods = new ArrayList<>();
        public float avgMood() {
            if (moods.isEmpty()) return 0;
            float s = 0; for (Mood m : moods) s += m.mood; return s / moods.size();
        }
    }
    /** Days from (today - n + 1) to today, oldest first. */
    public List<Day> lastDays(int n) {
        List<Day> out = new ArrayList<>();
        String t = today();
        for (int i = n - 1; i >= 0; i--) {
            Day d = new Day(); d.date = addDays(t, -i);
            String[] ds = dose(d.date);
            if (ds != null) { d.dose = Integer.parseInt(ds[0]); d.doseTime = ds[1]; }
            d.moods = moods(d.date);
            out.add(d);
        }
        return out;
    }
    public int streak() {
        String k = today(); int n = 0;
        if (!takenOn(k)) k = addDays(k, -1);
        while (takenOn(k) && n < 10000) { n++; k = addDays(k, -1); }
        return n;
    }
}
