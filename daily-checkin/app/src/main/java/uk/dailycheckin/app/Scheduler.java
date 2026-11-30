package uk.dailycheckin.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import java.util.Calendar;
import java.util.List;

/** Sets the daily alarms that raise the notifications. */
public class Scheduler {
    static final int RC_DOSE = 1, RC_REMIND = 2, RC_CHECKIN = 10, MAX_CHECKINS = 8;

    /** Next time today/tomorrow at the given minutes after midnight. */
    static long next(int minutes) {
        Calendar c = Calendar.getInstance();
        c.set(Calendar.HOUR_OF_DAY, minutes / 60);
        c.set(Calendar.MINUTE, minutes % 60);
        c.set(Calendar.SECOND, 0); c.set(Calendar.MILLISECOND, 0);
        if (c.getTimeInMillis() <= System.currentTimeMillis() + 1000) c.add(Calendar.DAY_OF_MONTH, 1);
        return c.getTimeInMillis();
    }

    static PendingIntent pi(Context ctx, int rc, String action, int idx) {
        Intent i = new Intent(ctx, AlarmReceiver.class).setAction(action).putExtra("idx", idx);
        return PendingIntent.getBroadcast(ctx, rc, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void set(Context ctx, long at, PendingIntent pi) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        boolean exact = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms();
        if (exact) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
    }

    public static void scheduleDose(Context ctx) {
        set(ctx, next(new Prefs(ctx).doseMinutes()), pi(ctx, RC_DOSE, AlarmReceiver.DOSE_ALARM, 0));
    }

    public static void scheduleCheckins(Context ctx) {
        Prefs p = new Prefs(ctx);
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        List<Integer> times = p.checkins();
        for (int i = 0; i < MAX_CHECKINS; i++) {
            PendingIntent pi = pi(ctx, RC_CHECKIN + i, AlarmReceiver.CHECKIN_ALARM, i);
            if (p.checkinsOn() && i < times.size()) set(ctx, next(times.get(i)), pi);
            else am.cancel(pi);
        }
    }

    public static void scheduleCheckin(Context ctx, int idx) {
        Prefs p = new Prefs(ctx);
        List<Integer> times = p.checkins();
        if (p.checkinsOn() && idx < times.size())
            set(ctx, next(times.get(idx)), pi(ctx, RC_CHECKIN + idx, AlarmReceiver.CHECKIN_ALARM, idx));
    }

    /** After a "No": remind again later today. Returns the time, or 0 if too late in the day. */
    public static long scheduleReminder(Context ctx) {
        Prefs p = new Prefs(ctx);
        long at = System.currentTimeMillis() + p.remindAfter() * 60_000L;
        Calendar end = Calendar.getInstance();
        end.set(Calendar.HOUR_OF_DAY, 23); end.set(Calendar.MINUTE, 30); end.set(Calendar.SECOND, 0);
        if (at > end.getTimeInMillis()) { cancelReminder(ctx); return 0; }
        set(ctx, at, pi(ctx, RC_REMIND, AlarmReceiver.REMIND_ALARM, 0));
        p.setNextReminder(at);
        return at;
    }

    public static void cancelReminder(Context ctx) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        am.cancel(pi(ctx, RC_REMIND, AlarmReceiver.REMIND_ALARM, 0));
        new Prefs(ctx).setNextReminder(0);
    }

    public static void scheduleAll(Context ctx) {
        scheduleDose(ctx);
        scheduleCheckins(ctx);
        // Restore a pending "No" reminder (e.g. after a reboot)
        Prefs p = new Prefs(ctx);
        long r = p.nextReminder();
        if (r > 0) {
            if (Db.get(ctx).takenOn(Db.today())) cancelReminder(ctx);
            else set(ctx, Math.max(r, System.currentTimeMillis() + 60_000), pi(ctx, RC_REMIND, AlarmReceiver.REMIND_ALARM, 0));
        }
    }
}
