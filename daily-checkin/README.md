# Daily Check-in

A private Android app for tracking whether you've taken your daily medication and how your day is going.
Everything is stored on the phone only. The app has no internet permission and backup is turned off.

## What it does

- **Daily dose question** (default 09:00): "Have you taken your medication?" — set the name in Settings — with **Yes** / **No, not yet** buttons.
  - Yes: logs the time and clears the question.
  - No: asks again after 60 minutes (you can change this), and keeps asking until you say Yes or it's 23:30.
- **Day check-ins** (default 12:00, 16:00, 20:00, up to 8 times): "How's your day going?" with **Rough / Okay / Good** buttons.
- **In the app**
  - Today: tap the big circle to log your dose, log your mood with an optional note.
  - Report: your streak, doses this week and in the last 30 days, your usual mood, a 30-day chart, how many check-ins were Rough/Okay/Good, and day-by-day history (tap a day to fix it).
  - Share a 30-day summary through your phone's share menu, for example in a message to your GP.
  - Settings: question times, how long to wait before reminding again, medication name, test notifications.

## Getting the APK

The **Daily Check-in app** workflow (`.github/workflows/daily-checkin.yml`) builds it with Google's official Android tools
whenever this folder changes on the `daily-checkin` branch, or when you run it from the Actions tab.
On your phone, open the repo's **Releases** page and download `DailyCheckin.apk` from the newest "Daily Check-in" release.

Updates are signed with a fixed key, kept in the repo secrets `DAILYCHECKIN_KEYSTORE_B64` and `DAILYCHECKIN_KS_PASS`,
so a new version installs over the old one without losing your data.

This app is separate from Hub (`android/`) and shares no code, keys or settings with it.

## Installing on the phone
Open the APK and allow "Install unknown apps" for your browser or file manager when asked.
Play Protect may warn you because the app isn't from the Play Store. Choose **Install anyway**.
When the app opens, allow notifications.

If questions arrive late, go to **App info → Battery → Unrestricted**.
