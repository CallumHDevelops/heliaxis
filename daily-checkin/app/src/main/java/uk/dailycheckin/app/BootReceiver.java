package uk.dailycheckin.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Alarms are wiped on reboot or app update; put them back. */
public class BootReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context ctx, Intent intent) {
        Notifs.createChannels(ctx);
        Scheduler.scheduleAll(ctx);
    }
}
