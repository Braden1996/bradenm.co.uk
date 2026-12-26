import { expect, test } from "bun:test";

import { phoneSlowdown } from "./machine-speed";

test("every machine stands in for the same phone", () => {
  expect(phoneSlowdown(74)).toBe(4);
  expect(phoneSlowdown(148)).toBe(2);
  expect(phoneSlowdown(37)).toBe(8);
});

test("a machine slower than the phone is not sped up", () => {
  expect(phoneSlowdown(1000)).toBe(1);
});
