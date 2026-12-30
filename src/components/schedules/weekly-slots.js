// Giờ học mỗi tuần đang áp dụng; giờ đã bị thay có to_date.
export const openSlots = { where: { toDate: null }, orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }] };

export const toSlot = ({ weekday, startTime, endTime }) => ({ weekday, startTime, endTime });
