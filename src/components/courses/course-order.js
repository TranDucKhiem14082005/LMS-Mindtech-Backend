import { orderBy } from '../../libraries/http.js';

export const COURSE_SORTS = { sorts: ['program', 'name', '-name', 'createdAt', '-createdAt'], defaultSort: 'program' };

// Theo chương trình rồi tới thứ tự học trong chương trình; khóa chưa xếp chương trình đứng cuối.
export const BY_PROGRAM = [{ program: { position: 'asc' } }, { position: 'asc' }, { name: 'asc' }, { id: 'asc' }];

export const courseOrderBy = (sort) => (sort === 'program' ? BY_PROGRAM : orderBy(sort, 'name'));
