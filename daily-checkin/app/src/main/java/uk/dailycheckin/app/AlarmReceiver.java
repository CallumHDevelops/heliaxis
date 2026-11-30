package uk.dailycheckin.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** Handles alarms firing and the buttons tapped in notifications. */
public class AlarmReceiver extends BroadcastReceiver {
    static final String DOSE_ALARM = "uk.dailycheckin.DOSE_ALARM";
    static final String REMIND_ALARM = "uk.dailycheckin.REMIND_ALARM";
    static final String CHECKIN_ALARM = "uk.dailycheckin.CHECKIN_ALARM";
    static final String DOSE_YES = "uk.dailycheckin.DOSE_YES";
    static final String DOSE_NO = "uk.dailycheckin.DOSE_NO";
    static final String MOOD = "uk.dailycheckin.MOOD";

    @Override public void onReceive(Context ctx, Intent intent) {
        String a = intent.getAction();
        if (a == null) return;
        Db db = Db.get(ctx);
        Notifs.createChannels(ctx);
        String date = intent.getStringExtra("date");
        if (date == null) date = Db.today();

        switch (a) {
            case DOSE_ALARM:
                Scheduler.scheduleDose(ctx); // tomorrow's
                if (!db.takenOn(Db.today())) Notifs.showDose(ctx, false);
                break;
            case REMIND_ALARM:
                new Prefs(ctx).setNextReminder(0);
                if (!db.takenOn(Db.today())) Notifs.showDose(ctx, true);
                break;
            case CHECKIN_ALARM:
                Scheduler.scheduleCheckin(ctx, intent.getIntExtra("idx", 0));
                Notifs.showCheckin(ctx);
                break;
            case DOSE_YES: {
                String t = Db.nowTime();
                db.setDose(date, Db.TAKEN, date.equals(Db.today()) ? t : "");
                Notifs.cancel(ctx, Notifs.ID_DOSE);
                Scheduler.cancelReminder(ctx);
                Notifs.confirm(ctx, "Logged: taken at " + t);
                break;
            }
            case DOSE_NO: {
                if (!db.takenOn(date)) db.setDose(date, Db.NOT_YET, "");
                Notifs.cancel(ctx, Notifs.ID_DOSE);
                long at = Scheduler.scheduleReminder(ctx);
                Notifs.confirm(ctx, at > 0
                        ? "OK, I'll ask again at " + new SimpleDateFormat("HH:mm", Locale.UK).format(new Date(at))
                        : "OK, logged as not taken today");
                break;
            }
            case MOOD: {
                int m = intent.getIntExtra("mood", 0);
                if (m >= 1 && m <= 3) {
                    db.addMood(date, Db.nowTime(), m, "", "notification");
                    Notifs.confirm(ctx, "Logged: " + Db.MOOD_NAMES[m]);
                }
                Notifs.cancel(ctx, Notifs.ID_CHECKIN);
                break;
            }
        }
        MainActivity.refreshIfOpen();
    }
}
