import assert from "node:assert/strict";
import test from "node:test";
import { calendarMonthDays, calendarPostState, calendarScheduleForDate, groupCalendarPosts, isPostOverdue, shiftCalendarMonth, vietnamDateKey, type CalendarPost } from "./content-calendar.ts";

const now = Date.parse("2026-12-04T05:00:00Z");
const post: CalendarPost = { id: "a", title: "Bài viết", mediaUrls: [], status: "pending_review", scheduledAt: "2026-12-04T06:00:00Z" };

test("Lịch gom bài theo ngày Việt Nam, kể cả sát nửa đêm và ngày đăng thực tế", () => {
  assert.equal(vietnamDateKey("2026-12-03T18:30:00Z"), "2026-12-04");
  assert.equal(vietnamDateKey("2026-12-04T00:30:00+07:00"), "2026-12-04");
  const grouped = groupCalendarPosts([
    { ...post, id: "late", scheduledAt: "2026-12-03T18:30:00Z" },
    { ...post, id: "published", status: "published", publishedAt: "2026-12-04T18:30:00Z" },
    { ...post, id: "none", scheduledAt: null },
    { ...post, id: "invalid", scheduledAt: "không hợp lệ" },
  ]);
  assert.deepEqual(grouped.byDate.get("2026-12-04")?.map((item) => item.id), ["late"]);
  assert.deepEqual(grouped.byDate.get("2026-12-05")?.map((item) => item.id), ["published"]);
  assert.deepEqual(grouped.unscheduled.map((item) => item.id), ["none", "invalid"]);
});

test("Tháng bắt đầu từ thứ Hai và đủ tuần, không làm mất ngày cuối tháng", () => {
  const days = calendarMonthDays("2026-12");
  assert.equal(days.length, 35);
  assert.deepEqual(days[0], { key: "2026-11-30", day: 30, inMonth: false });
  assert.deepEqual(days[1], { key: "2026-12-01", day: 1, inMonth: true });
  assert.deepEqual(days[34], { key: "2027-01-03", day: 3, inMonth: false });
  assert.equal(calendarMonthDays("2028-02").filter((day) => day.inMonth).length, 29);
  assert.equal(shiftCalendarMonth("2026-12", 1), "2027-01");
  assert.equal(shiftCalendarMonth("2027-01", -1), "2026-12");
});

test("Bài chưa đăng được xếp trong ngày theo lịch hiện tại, bỏ mốc đăng cũ", () => {
  const grouped = groupCalendarPosts([
    { ...post, id: "later", scheduledAt: "2026-12-04T09:00:00Z", publishedAt: "2026-11-30T00:00:00Z" },
    { ...post, id: "first", scheduledAt: "2026-12-04T05:00:00Z" },
  ]);
  assert.deepEqual(grouped.byDate.get("2026-12-04")?.map((item) => item.id), ["first", "later"]);
});

test("Màu phản ánh vòng duyệt và quá hạn ưu tiên đỏ, bài đã đăng vẫn xanh lá", () => {
  assert.equal(isPostOverdue({ status: "pending_client", scheduledAt: "2026-12-04T05:00:00Z" }, now), true);
  assert.equal(isPostOverdue({ status: "published", scheduledAt: "2026-12-01T00:00:00Z" }, now), false);
  assert.equal(isPostOverdue({ status: "approved", scheduledAt: null }, now), false);
  assert.equal(calendarPostState(post, now).tone, "internal");
  assert.equal(calendarPostState({ ...post, status: "changes_requested" }, now).tone, "internal");
  assert.equal(calendarPostState({ ...post, status: "pending_client" }, now).tone, "client");
  assert.equal(calendarPostState({ ...post, status: "approved" }, now).tone, "ready");
  assert.equal(calendarPostState({ ...post, status: "scheduled" }, now).tone, "ready");
  assert.equal(calendarPostState({ ...post, status: "published", scheduledAt: "2026-12-01T00:00:00Z" }, now).tone, "published");
  assert.equal(calendarPostState({ ...post, scheduledAt: "2026-12-04T05:00:00Z", locked: true }, now).tone, "overdue");
  assert.equal(calendarPostState({ ...post, scheduledAt: null }, now).tone, "internal");
});

test("dropping an unscheduled post defaults to 08:00 Vietnam time", () => {
  assert.equal(calendarScheduleForDate("2026-12-10", null), "2026-12-10T08:00");
});

test("dropping a scheduled post preserves its Vietnam wall-clock time", () => {
  assert.equal(calendarScheduleForDate("2026-12-10", "2026-12-09T20:45:00.000Z"), "2026-12-10T03:45");
  assert.equal(calendarScheduleForDate("2026-12-10", "2026-12-09T14:30:00+07:00"), "2026-12-10T14:30");
});

test("invalid saved time gets the default while invalid calendar dates are rejected", () => {
  assert.equal(calendarScheduleForDate("2026-12-10", "invalid"), "2026-12-10T08:00");
  assert.equal(calendarScheduleForDate("2026-02-30", null), null);
  assert.equal(calendarScheduleForDate("not-a-date", null), null);
});

test("tự động chọn giờ trống cách ít nhất 4 giờ khi kéo bài chưa xếp lịch vào ngày đã có bài", () => {
  const testNow = Date.parse("2026-12-16T10:00:00+07:00");
  assert.equal(
    calendarScheduleForDate("2026-12-21", null, {
      now: testNow,
      otherDates: ["2026-12-21T08:00:00+07:00"],
    }),
    "2026-12-21T12:00",
  );
  assert.equal(
    calendarScheduleForDate("2026-12-24", null, {
      now: testNow,
      otherDates: ["2026-12-24T07:30:00+07:00"],
    }),
    "2026-12-24T12:00",
  );
  assert.equal(
    calendarScheduleForDate("2026-12-24", null, {
      now: testNow,
      otherDates: ["2026-12-24T07:30:00+07:00", "2026-12-24T15:30:00+07:00", "2026-12-24T19:30:00+07:00", "2026-12-24T23:30:00+07:00"],
    }),
    "2026-12-24T11:30",
  );
  assert.equal(
    calendarScheduleForDate("2026-12-16", null, {
      now: Date.parse("2026-12-16T17:00:00+07:00"),
      otherDates: [],
    }),
    "2026-12-16T20:00",
  );
});

test("khách trả bài và khách duyệt trước có màu riêng", () => {
  const now = Date.parse("2026-12-08T00:00:00Z");
  const post = { id: "a", title: "A", mediaUrls: [], status: "pending_review", scheduledAt: null };
  assert.equal(calendarPostState({ ...post, customerReturned: true }, now).tone, "returned");
  assert.equal(calendarPostState({ ...post }, now).tone, "internal");
  assert.equal(calendarPostState({ ...post, status: "pending_review", customerApproved: true }, now).tone, "clientDone");
  assert.equal(calendarPostState({ ...post, status: "pending_client" }, now).tone, "client");
});
