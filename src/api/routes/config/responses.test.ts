import { expect, it } from "vitest";

import { documentedApi, requestFor } from "../../test-utils";
import configRoutes from "./config.routes";

it("GET /config 200 replies to anyone as declared", async () => {
  const anyone = documentedApi(configRoutes, (_c, next) => next());
  expect(await anyone(requestFor("GET /config 200"), { env: {} })).toMatchObject({ status: 200 });
});
