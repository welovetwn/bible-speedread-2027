/* PersonalStatsCalculator 移植：個人讀經統計。 */
'use strict';

const Stats = {
  // plan: 計劃 json；progress: { planDate: 'done'|'not_completed' }；todayStr: 'yyyy-MM-dd'
  calc(plan, progress, todayStr) {
    const entries = plan.entries;
    const due = entries.filter(e => e.planDate <= todayStr);
    const completed = Object.values(progress).filter(s => s === 'done').length;
    const notCompleted = Object.values(progress).filter(s => s === 'not_completed').length;
    const unreportedDue = due.filter(e => !progress[e.planDate]).length;
    const total = entries.length;

    // 連續完成天數（依計劃日期往回推）
    const dates = entries.map(e => e.planDate).sort();
    let cursor = null;
    for (const d of dates) if (d <= todayStr) cursor = d;
    // 今天未完成（未回報或回報未完成）不算中斷——今天還沒結束，從前一個計劃日起往回數
    if (cursor === todayStr && progress[cursor] !== 'done') {
      cursor = dates.filter(d => d < cursor).pop() || null;
    }
    let streak = 0;
    while (cursor && progress[cursor] === 'done') {
      streak++;
      cursor = dates.filter(d => d < cursor).pop() || null;
    }

    // 按月統計
    const byMonth = {};
    for (const e of entries) {
      const ym = e.planDate.substring(0, 7);
      if (!byMonth[ym]) byMonth[ym] = { yearMonth: ym, totalDays: 0, completedDays: 0, notCompletedDays: 0, unreportedDays: 0 };
      const m = byMonth[ym];
      m.totalDays++;
      if (progress[e.planDate] === 'done') m.completedDays++;
      else if (progress[e.planDate] === 'not_completed') m.notCompletedDays++;
      else if (e.planDate <= todayStr) m.unreportedDays++;
    }

    return {
      totalDays: total,
      completedDays: completed,
      notCompletedDays: notCompleted,
      unreportedDueDays: unreportedDue,
      dueDays: due.length,
      completionRate: total === 0 ? 0 : completed / total,
      expectedRate: total === 0 ? 0 : due.length / total,
      currentStreak: streak,
      monthlyOverview: Object.values(byMonth).sort((a, b) => a.yearMonth < b.yearMonth ? -1 : 1),
    };
  },

  percent(v) { return (v * 100).toFixed(1) + '%'; },
};
