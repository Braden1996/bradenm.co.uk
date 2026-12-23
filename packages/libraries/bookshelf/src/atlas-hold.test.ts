import { expect, test } from "bun:test";

import { AtlasHold } from "./atlas-hold";

const REST = new AtlasHold().pose();

function run(hold: AtlasHold, milliseconds: number, frame = 16) {
  for (let passed = 0; passed < milliseconds; passed += frame) hold.step(frame);
}

test("a book at rest drifts gently around one pose", () => {
  const hold = new AtlasHold();
  const yaws: number[] = [];
  for (let second = 0; second < 40; second++) {
    run(hold, 500);
    yaws.push(hold.pose().yaw);
  }
  expect(Math.max(...yaws) - Math.min(...yaws)).toBeGreaterThan(0.2);
  for (const yaw of yaws) expect(Math.abs(yaw - REST.yaw)).toBeLessThan(0.2);
});

test("taking hold of a drifting book does not move it", () => {
  const hold = new AtlasHold();
  run(hold, 3000);
  const before = hold.pose();
  hold.grab();
  const after = hold.pose();
  expect(after.yaw).toBeCloseTo(before.yaw, 6);
  expect(after.pitch).toBeCloseTo(before.pitch, 6);
  expect(after.float).toBeCloseTo(before.float, 6);
  run(hold, 500);
  expect(hold.pose().yaw).toBeCloseTo(before.yaw, 3);
});

test("a held book follows the hand and swings back when let go", () => {
  const hold = new AtlasHold();
  hold.grab();
  hold.turn(1.2, 0.3);
  run(hold, 400);
  expect(hold.pose().yaw).toBeCloseTo(REST.yaw + 1.2, 2);
  hold.release();
  run(hold, 1400);
  expect(Math.abs(hold.pose().yaw - REST.yaw)).toBeLessThan(0.2);
  expect(Math.abs(hold.pose().pitch - REST.pitch)).toBeLessThan(0.1);
});

test("a book spun most of the way round finishes the turn instead of undoing it", () => {
  const hold = new AtlasHold();
  hold.grab();
  hold.turn(5, 0);
  run(hold, 400);
  hold.release();
  // It is the same place to look at, a full turn back, and still ahead of it is home.
  expect(hold.pose().yaw).toBeCloseTo(REST.yaw + 5 - Math.PI * 2, 1);
  run(hold, 1400);
  expect(Math.abs(hold.pose().yaw - REST.yaw)).toBeLessThan(0.2);
});

test("a book cannot be tipped right over, however far it is pushed", () => {
  const hold = new AtlasHold();
  hold.grab();
  for (let push = 0; push < 20; push++) hold.turn(0, 1);
  run(hold, 1000);
  expect(hold.pose().pitch).toBeLessThan(0.81);
});

test("a book turned with the keys stays until it is sent home", () => {
  const hold = new AtlasHold();
  hold.place(Math.PI, 0);
  run(hold, 5000);
  expect(hold.pose().yaw).toBeCloseTo(REST.yaw + Math.PI, 2);
  hold.home();
  run(hold, 2000);
  expect(Math.cos(hold.pose().yaw - REST.yaw)).toBeGreaterThan(0.97);
});

test("movement does not depend on the frame rate", () => {
  const [fast, slow] = [8, 32].map((frame) => {
    const hold = new AtlasHold();
    hold.grab();
    hold.turn(1, 0);
    run(hold, 128, frame);
    hold.release();
    run(hold, 256, frame);
    return hold.pose().yaw;
  });
  expect(Math.abs((fast ?? 0) - (slow ?? 1))).toBeLessThan(0.02);
});

test("a book on a slow machine stops drifting, and still follows the hand", () => {
  const hold = new AtlasHold();
  run(hold, 3000);
  expect(hold.still).toBe(false);
  hold.quieten();
  run(hold, 8000);
  expect(hold.still).toBe(true);
  expect(hold.pose().yaw).toBeCloseTo(REST.yaw, 2);
  hold.grab();
  hold.turn(1, 0);
  expect(hold.still).toBe(false);
  run(hold, 400);
  expect(hold.pose().yaw).toBeCloseTo(REST.yaw + 1, 1);
  hold.release();
  run(hold, 4000);
  expect(hold.still).toBe(true);
});
