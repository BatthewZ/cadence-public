export const MY_TASKS_PERIOD_DAYS = { week: 7, fortnight: 14, month: 30 } as const;
export type MyTasksPeriod = keyof typeof MY_TASKS_PERIOD_DAYS;

export const PROJECT_UPCOMING_DAYS = 30;

export const OVERDUE_LIST_LIMIT = 20;
