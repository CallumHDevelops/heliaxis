package uk.dailycheckin.app;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.view.View;

import java.util.ArrayList;
import java.util.List;

/** Last 30 days: a bar per day for mood, a dot under it for the dose. */
public class ChartView extends View {
    private List<Db.Day> days = new ArrayList<>();
    private final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float d;
    int line, muted, coral;
    int[] moodColors;

    public ChartView(Context c) {
        super(c);
        d = c.getResources().getDisplayMetrics().density;
    }
    public void setDays(List<Db.Day> list) { days = list; invalidate(); }

    @Override protected void onMeasure(int w, int h) {
        setMeasuredDimension(MeasureSpec.getSize(w), (int) (150 * d));
    }

    @Override protected void onDraw(Canvas c) {
        if (days.isEmpty()) return;
        float W = getWidth(), H = getHeight();
        float labelH = 16 * d, dotZone = 18 * d, top = 4 * d;
        float chartH = H - labelH - dotZone - top;
        float slot = W / days.size(), bw = Math.max(2 * d, slot * 0.62f);

        // baseline
        p.setStyle(Paint.Style.FILL); p.setColor(line);
        c.drawRect(0, top + chartH, W, top + chartH + d, p);

        for (int i = 0; i < days.size(); i++) {
            Db.Day day = days.get(i);
            float cx = slot * i + slot / 2;
            float avg = day.avgMood();
            if (avg > 0) {
                int idx = Math.max(1, Math.min(3, Math.round(avg)));
                p.setColor(moodColors[idx]);
                float bh = chartH * (avg / 3f);
                c.drawRoundRect(new RectF(cx - bw / 2, top + chartH - bh, cx + bw / 2, top + chartH), 3 * d, 3 * d, p);
            }
            float r = Math.min(slot * 0.32f, 4.5f * d), cy = top + chartH + dotZone / 2 + 2 * d;
            if (day.dose == Db.TAKEN) {
                p.setStyle(Paint.Style.FILL); p.setColor(coral);
                c.drawCircle(cx, cy, r, p);
            } else {
                p.setStyle(Paint.Style.STROKE); p.setStrokeWidth(1.4f * d); p.setColor(muted);
                c.drawCircle(cx, cy, r - 0.7f * d, p);
                p.setStyle(Paint.Style.FILL);
            }
        }
        p.setColor(muted); p.setTextSize(12 * d);
        String first = new java.text.SimpleDateFormat("d MMM", java.util.Locale.UK).format(Db.parse(days.get(0).date).getTime());
        p.setTextAlign(Paint.Align.LEFT); c.drawText(first, 0, H - 2 * d, p);
        p.setTextAlign(Paint.Align.RIGHT); c.drawText("Today", W, H - 2 * d, p);
    }
}
