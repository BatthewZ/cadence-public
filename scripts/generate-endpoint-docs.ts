import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { apiSpec } from "../src/api/routes";
import { renderEndpointDocs } from "./endpoint-docs/render";

const page = join(import.meta.dirname, "../docs/api/endpoints.md");

writeFileSync(page, renderEndpointDocs(apiSpec()));
