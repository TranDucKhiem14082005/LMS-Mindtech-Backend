const RANK = { active: 0, upcoming: 1, finished: 2 };

export const byStatus = (a, b) => RANK[a.status] - RANK[b.status];
