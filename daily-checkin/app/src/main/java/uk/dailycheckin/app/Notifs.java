package uk.dailycheckin.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;

public class Notifs {
    static final String CH_DOSE = "dose", CH_CHECKIN = "checkin", CH_CONFIRM = "confirm";
    static final int ID_DOSE = 100, ID_CHECKIN = 200, ID_CONFIRM = 300;
    static final int CORAL = Color.parseColor("#FF6F57");

    public static void createChannels(Context ctx) {
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        NotificationChannel d = new NotificationChannel(CH_DOSE, "Dose question", NotificationManager.IMPORTANCE_HIGH);
        d.setDescription("Daily \"have you taken it?\" question and reminders");
        NotificationChannel c = new NotificationChannel(CH_CHECKIN, "Day check-ins", NotificationManager.IMPORTANCE_DEFAULT);
        c.setDescription("\"How's your day going?\" through the day");
        NotificationChannel k = new NotificationChannel(CH_CONFIRM, "Confirmations", NotificationManager.IMPORTANCE_LOW);
        k.setDescription("Short \"logged\" messages after you answer");
        nm.createNotificationChannel(d); nm.createNotificationChannel(c); nm.createNotificationChannel(k);
    }

    static PendingIntent openApp(Context ctx) {
        Intent i = new Intent(ctx, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(ctx, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static PendingIntent action(Context ctx, int rc, String action, String date, int mood) {
        Intent i = new Intent(ctx, AlarmReceiver.class).setAction(action).putExtra("date", date).putExtra("mood", mood);
        return PendingIntent.getBroadcast(ctx, rc, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    public static void showDose(Context ctx, boolean reminder) {
        String date = Db.today();
        String label = new Prefs(ctx).label();
        Notification n = new Notification.Builder(ctx, CH_DOSE)
                .setSmallIcon(R.drawable.ic_notif)
                .setColor(CORAL)
                .setContentTitle(reminder ? "Reminder: taken your " + label + " yet?" : "Have you taken your " + label + "?")
                .setContentText(reminder ? "Tap Yes once you have." : "Quick answer below.")
                .setContentIntent(openApp(ctx))
                .setCategory(Notification.CATEGORY_REMINDER)
                .setAutoCancel(false)
                .addAction(new Notification.Action.Builder(null, "Yes", action(ctx, 101, AlarmReceiver.DOSE_YES, date, 0)).build())
                .addAction(new Notification.Action.Builder(null, "No, not yet", action(ctx, 102, AlarmReceiver.DOSE_NO, date, 0)).build())
                .build();
        ctx.getSystemService(NotificationManager.class).notify(ID_DOSE, n);
    }

    public static void showCheckin(Context ctx) {
        String date = Db.today();
        Notification n = new Notification.Builder(ctx, CH_CHECKIN)
                .setSmallIcon(R.drawable.ic_notif)
                .setColor(CORAL)
                .setContentTitle("How's your day going?")
                .setContentText("Tap an answer, or open the app to add a note.")
                .setContentIntent(openApp(ctx))
                .setAutoCancel(true)
                .addAction(new Notification.Action.Builder(null, "Rough", action(ctx, 201, AlarmReceiver.MOOD, date, Db.ROUGH)).build())
                .addAction(new Notification.Action.Builder(null, "Okay", action(ctx, 202, AlarmReceiver.MOOD, date, Db.OKAY)).build())
                .addAction(new Notification.Action.Builder(null, "Good", action(ctx, 203, AlarmReceiver.MOOD, date, Db.GOOD)).build())
                .build();
        ctx.getSystemService(NotificationManager.class).notify(ID_CHECKIN, n);
    }

    /** A quiet note that disappears after a few seconds. */
    public static void confirm(Context ctx, String text) {
        Notification n = new Notification.Builder(ctx, CH_CONFIRM)
                .setSmallIcon(R.drawable.ic_notif)
                .setColor(CORAL)
                .setContentTitle(text)
                .setContentIntent(openApp(ctx))
                .setAutoCancel(true)
                .setTimeoutAfter(5000)
                .build();
        ctx.getSystemService(NotificationManager.class).notify(ID_CONFIRM, n);
    }

    public static void cancel(Context ctx, int id) { ctx.getSystemService(NotificationManager.class).cancel(id); }
}
