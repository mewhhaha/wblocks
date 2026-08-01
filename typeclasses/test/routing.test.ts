import { from_nullable } from "@mewhhaha/typeclasses/maybe";
import { Left } from "@mewhhaha/typeclasses/either";
import {
  Effect,
  Program,
  type Uses,
} from "@mewhhaha/typeclasses/effects";
import { run_reader } from "@mewhhaha/typeclasses/reader";
import {
  type AsTask,
  from_fn,
  run_task,
} from "@mewhhaha/typeclasses/task";
import {
  check,
  string_arbitrary,
} from "@mewhhaha/typeclasses/quickcheck";
import { describe, expect, it } from "vitest";
import {
  dynamic_route,
  match_route,
  route_request_reader,
  run_router,
  select_route,
  static_route,
  type RouteDefinition,
  type Router,
} from "../src/routing.ts";

type TestRoute =
  | readonly ["dynamic", string]
  | readonly ["static_get"]
  | readonly ["static_post"];

const routes: readonly RouteDefinition<TestRoute>[] = [
  static_route<TestRoute>("GET", "/static", ["static_get"]),
  static_route<TestRoute>("POST", "/static", ["static_post"]),
  dynamic_route<TestRoute>("DELETE", (path) => {
    const prefix = "/dynamic/";

    if (!path.startsWith(prefix)) {
      return from_nullable<TestRoute>(null);
    }

    return from_nullable<TestRoute>(["dynamic", path.slice(prefix.length)]);
  }),
];

const test_route = (request: {
  readonly method: string;
  readonly path: string;
}) => match_route(routes, request);

describe("match_route", () => {
  it("continues after a path match with the wrong method", () => {
    expect(
      match_route(routes, { method: "POST", path: "/static" }).value(),
    ).toEqual(["Right", ["static_post"]]);
  });

  it("returns the rejected method when only the path matches", () => {
    expect(
      match_route(routes, { method: "PATCH", path: "/static" }).value(),
    ).toEqual(["Left", ["method_not_allowed", "PATCH"]]);
  });

  it("returns the rejected path when no definition matches", () => {
    expect(
      match_route(routes, { method: "GET", path: "/missing" }).value(),
    ).toEqual(["Left", ["not_found", "/missing"]]);
  });

  it("returns captures produced by a dynamic path matcher", () => {
    expect(
      match_route(routes, {
        method: "DELETE",
        path: "/dynamic/credential-1",
      }).value(),
    ).toEqual(["Right", ["dynamic", "credential-1"]]);
  });

  it("round-trips every generated dynamic path capture", () => {
    const report = check({
      arbitrary: string_arbitrary({
        alphabet: "abcdefghijklmnopqrstuvwxyz0123456789-_/.",
        max_length: 80,
      }),
      seed: 42,
      iterations: 500,
      property: (capture) => {
        const route = match_route(routes, {
          method: "DELETE",
          path: `/dynamic/${capture}`,
        }).value();

        if (Left.is(route)) {
          return false;
        }

        const [route_type, route_capture] = route[1];
        return route_type === "dynamic" && route_capture === capture;
      },
    });

    expect(report.iterations).toBe(500);
  });
});

describe("run_router", () => {
  it("defers route selection and its selected task until interpretation", async () => {
    let route_selected = false;
    let task_started = false;
    const test_request_program = Program.scope<
      Router<TestRoute> | Uses<AsTask>
    >();
    const program = test_request_program(function* () {
      const selected_route = yield* select_route<TestRoute>();
      const route = selected_route.value();

      if (Left.is(route)) {
        return route[1][0];
      }

      return yield* from_fn(async () => {
        task_started = true;
        return route[1][0];
      });
    });
    const matcher = (request: {
      readonly method: string;
      readonly path: string;
    }) => {
      route_selected = true;
      return test_route(request);
    };

    expect(route_selected).toBe(false);
    expect(task_started).toBe(false);

    const result = await Effect.interpret(program)
      .handle((effect) => run_router(effect, matcher))
      .handle((effect) =>
        run_reader(
          route_request_reader,
          effect,
          { method: "GET", path: "/static" },
        )
      )
      .run(run_task);

    expect(result).toBe("static_get");
    expect(route_selected).toBe(true);
    expect(task_started).toBe(true);
  });
});
