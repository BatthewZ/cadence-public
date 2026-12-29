import { z } from "zod";

export const clientIdSchema = z.uuid().optional();
