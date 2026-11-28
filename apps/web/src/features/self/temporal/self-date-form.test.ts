import { describe, expect, it } from 'vitest';
import { EMPTY_DATE_DRAFT, isValidDateBody, toDateBody } from './self-date-form';

function body(overrides: Partial<ReturnType<typeof toDateBody>> = {}) {
  return {
    ...toDateBody({ ...EMPTY_DATE_DRAFT, title: '她的生日', month: '12', day: '1' }),
    ...overrides,
  };
}

describe('v5.10 纪念日表单校验', () => {
  it('合法的月日与提前天数', () => {
    expect(isValidDateBody(body())).toBe(true);
    for (const leadDays of [0, 1, 2, 3, 4, 5, 6, 7]) {
      expect(isValidDateBody(body({ leadDays }))).toBe(true);
    }
  });

  it('拦截越界：月日、提前天数、年份', () => {
    expect(isValidDateBody(body({ month: 0 }))).toBe(false);
    expect(isValidDateBody(body({ day: 32 }))).toBe(false);
    expect(isValidDateBody(body({ leadDays: 8 }))).toBe(false);
    expect(isValidDateBody(body({ year: 1800 }))).toBe(false);
    expect(isValidDateBody(body({ year: new Date().getFullYear() + 2 }))).toBe(false);
  });

  it('空标题拒绝', () => {
    expect(isValidDateBody(body({ title: '   ' }))).toBe(false);
  });
});
