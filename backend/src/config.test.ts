import { describe, expect, test } from "bun:test";
import { ConfigError, loadConfig } from "./config";

const secret = "a".repeat(32);
const defaultHours = {
  monday: [{ start: "09:00", end: "18:00" }],
  tuesday: [{ start: "09:00", end: "18:00" }],
  wednesday: [{ start: "09:00", end: "18:00" }],
  thursday: [{ start: "09:00", end: "18:00" }],
  friday: [{ start: "09:00", end: "18:00" }],
  saturday: [],
  sunday: [],
};

function expectConfigError(
  env: Record<string, string | undefined>,
  field: string,
  reason?: RegExp,
) {
  let caught: unknown;
  try {
    loadConfig(env);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ConfigError);
  const configError = caught as ConfigError;
  expect(configError.field).toBe(field);
  expect(configError.message).toContain(field);
  if (reason) {
    expect(configError.message).toMatch(reason);
  }
  return configError;
}

describe("loadConfig", () => {
  test("applies defaults when optional variables are absent", () => {
    const result = loadConfig({ HOST_SECRET: secret });

    expect(result.config.timezone).toBe("UTC");
    expect(result.config.workingHours).toEqual(defaultHours);
    expect(result.config.secret).toBe(secret);
    expect(result.databasePath).toBe("data/callme.sqlite");
    expect(result.port).toBe(3000);
  });

  test("reads PORT and rejects invalid port values", () => {
    expect(loadConfig({ HOST_SECRET: secret, PORT: "8080" }).port).toBe(8080);

    for (const port of ["", "0", "65536", "-1", "abc", "3000.5"]) {
      expectConfigError({ HOST_SECRET: secret, PORT: port }, "PORT");
    }
  });

  test("reads all provided values", () => {
    const workingHours = JSON.stringify({
      monday: [
        { start: "09:00", end: "13:00" },
        { start: "14:00", end: "18:00" },
      ],
      saturday: [{ start: "10:00", end: "12:00" }],
    });

    const result = loadConfig({
      HOST_TIMEZONE: "Europe/Moscow",
      HOST_WORKING_HOURS: workingHours,
      HOST_SECRET: secret,
      DATABASE_PATH: "/tmp/callme.sqlite",
    });

    expect(result.config.timezone).toBe("Europe/Moscow");
    expect(result.config.workingHours).toEqual({
      monday: [
        { start: "09:00", end: "13:00" },
        { start: "14:00", end: "18:00" },
      ],
      tuesday: [],
      wednesday: [],
      thursday: [],
      friday: [],
      saturday: [{ start: "10:00", end: "12:00" }],
      sunday: [],
    });
    expect(result.databasePath).toBe("/tmp/callme.sqlite");
  });

  test("accepts touching intervals and sorts intervals within a day", () => {
    const result = loadConfig({
      HOST_SECRET: secret,
      HOST_WORKING_HOURS: JSON.stringify({
        monday: [
          { start: "14:00", end: "18:00" },
          { start: "09:00", end: "14:00" },
        ],
      }),
    });

    expect(result.config.workingHours.monday).toEqual([
      { start: "09:00", end: "14:00" },
      { start: "14:00", end: "18:00" },
    ]);
  });

  test("requires HOST_SECRET to be present and at least 32 characters", () => {
    expectConfigError({}, "HOST_SECRET", /required|missing/i);
    expectConfigError({ HOST_SECRET: "" }, "HOST_SECRET", /32/);
    expectConfigError({ HOST_SECRET: "a".repeat(31) }, "HOST_SECRET", /32/);
    expect(() => loadConfig({ HOST_SECRET: "a".repeat(32) })).not.toThrow();
  });

  test("rejects invalid HOST_TIMEZONE instead of falling back to UTC", () => {
    expectConfigError(
      { HOST_SECRET: secret, HOST_TIMEZONE: "Invalid/Zone" },
      "HOST_TIMEZONE",
      /Invalid\/Zone/,
    );
    expectConfigError(
      { HOST_SECRET: secret, HOST_TIMEZONE: "" },
      "HOST_TIMEZONE",
    );
  });

  test("rejects malformed HOST_WORKING_HOURS JSON and structure", () => {
    const cases = [
      "{",
      "null",
      "[]",
      JSON.stringify({ monday: "09:00-18:00" }),
      JSON.stringify({ monday: [{ start: "09:00" }] }),
    ];

    for (const value of cases) {
      expectConfigError(
        { HOST_SECRET: secret, HOST_WORKING_HOURS: value },
        "HOST_WORKING_HOURS",
      );
    }
  });

  test("rejects unknown weekdays", () => {
    expectConfigError(
      {
        HOST_SECRET: secret,
        HOST_WORKING_HOURS: JSON.stringify({ funday: [] }),
      },
      "HOST_WORKING_HOURS",
      /funday/,
    );
  });

  test("rejects invalid HH:MM values", () => {
    for (const time of ["9:00", "24:00", "12:60", "0900", "09:0"]) {
      expectConfigError(
        {
          HOST_SECRET: secret,
          HOST_WORKING_HOURS: JSON.stringify({
            monday: [{ start: time, end: "18:00" }],
          }),
        },
        "HOST_WORKING_HOURS",
      );
    }
  });

  test("rejects intervals where start is not before end", () => {
    for (const interval of [
      { start: "10:00", end: "10:00" },
      { start: "11:00", end: "10:00" },
    ]) {
      expectConfigError(
        {
          HOST_SECRET: secret,
          HOST_WORKING_HOURS: JSON.stringify({ monday: [interval] }),
        },
        "HOST_WORKING_HOURS",
        /start.*end|start < end/i,
      );
    }
  });

  test("rejects overlapping intervals within a day", () => {
    expectConfigError(
      {
        HOST_SECRET: secret,
        HOST_WORKING_HOURS: JSON.stringify({
          monday: [
            { start: "09:00", end: "13:00" },
            { start: "12:00", end: "15:00" },
          ],
        }),
      },
      "HOST_WORKING_HOURS",
      /overlap/i,
    );
  });

  test("rejects an empty weekly schedule", () => {
    for (const schedule of [{}, { monday: [] }, { monday: [], sunday: [] }]) {
      expectConfigError(
        {
          HOST_SECRET: secret,
          HOST_WORKING_HOURS: JSON.stringify(schedule),
        },
        "HOST_WORKING_HOURS",
        /at least one|empty/i,
      );
    }
  });

  test("rejects an empty DATABASE_PATH", () => {
    expectConfigError(
      { HOST_SECRET: secret, DATABASE_PATH: "" },
      "DATABASE_PATH",
    );
    expectConfigError(
      { HOST_SECRET: secret, DATABASE_PATH: "   " },
      "DATABASE_PATH",
    );
  });
});
