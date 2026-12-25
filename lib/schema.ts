import { z } from "zod"

export const UnitSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  faction: z.enum(["central", "russia"]),
  strength: z.number().min(0).max(100),
  morale: z.number().min(0).max(100),
  kind: z.enum(["infantry", "cavalry", "artillery"]),
  echelon: z.enum(["army", "corps", "division"]).default("army"),
  parentId: z.string().min(1).optional(),
  maxStrength: z.number().min(0).max(100).optional(),
})

export const ProvinceSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  terrain: z.enum(["plains", "forest", "marsh", "mountain", "urban"]),
  neighbors: z.array(z.string()),
  rail: z.array(z.string()),
  owner: z.enum(["central", "russia"]),
  controller: z.enum(["central", "russia"]),
  supply: z.number().min(0).max(100),
  networkSupply: z.number().min(0).max(100).optional(),
  unrest: z.number().min(0).max(100),
  fort: z.number().min(0).max(3),
  fortPending: z.number().min(0).max(3).optional(),
  units: z.array(UnitSchema),
  depot: z.enum(["central", "russia"]).optional(),
  supplyModifier: z.number().min(-40).max(40).default(0),
})

const PurseSchema = z.object({
  mp: z.number().min(0).max(5000),
  ip: z.number().min(0).max(5000),
})

const BuildJobSchema = z.object({
  id: z.string().min(1),
  faction: z.enum(["central", "russia"]),
  provinceId: z.string(),
  kind: z.enum(["infantry", "cavalry", "artillery"]),
  remaining: z.number().int().min(0).max(4),
  name: z.string(),
  echelon: z.enum(["army", "corps", "division"]).optional(),
  parentId: z.string().min(1).optional(),
})

const CampaignResultSchema = z.object({
  grade: z.enum(["brilliant", "decisive", "victory", "marginal", "draw", "defeat"]),
  score: z.number(),
  reason: z.string(),
  captured: z.number(),
  available: z.number(),
  sudden: z.boolean(),
})

export const GameStateSchema = z.object({
  version: z.literal(1),
  turn: z.number().int().min(0),
  date: z.string(),
  seed: z.number().optional(),
  provinces: z.array(ProvinceSchema).min(1),
  scenario: z.enum(["gorlice"]).default("gorlice"),
  difficulty: z.enum(["easy", "normal", "hard"]).default("normal"),
  treasury: z
    .object({ central: PurseSchema, russia: PurseSchema })
    .default({ central: { mp: 0, ip: 0 }, russia: { mp: 0, ip: 0 } }),
  queue: z.array(BuildJobSchema).default([]),
  result: CampaignResultSchema.nullable().default(null),
  capturedOn: z.record(z.string(), z.number()).default({}),
  homeLost: z.boolean().default(false),
  cpStrengthLost: z.number().min(0).default(0),
})

export const ProposalSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("move"),
    unit: z.string(),
    to: z.string(),
  }),
  z.object({
    type: z.literal("attack"),
    from: z.string(),
    target: z.string(),
    units: z.array(z.string()),
  }),
  z.object({
    type: z.literal("fortify"),
    province: z.string(),
  }),
  z.object({
    type: z.literal("modify"),
    province: z.string(),
    field: z.enum(["unrest", "supply"]),
    delta: z.number(),
    reason: z.string(),
  }),
])

export const GameEventSchema = z.object({
  type: z.enum(["partisans", "strike", "epidemic", "breakthrough"]),
  province: z.string(),
  note: z.string().optional(),
})

export const GMTurnSchema = z.object({
  narration: z.string(),
  proposals: z.array(ProposalSchema),
  events: z.array(GameEventSchema),
  diplomacy: z.array(z.string()),
})

export const TurnNarrativeSchema = z.object({
  narration: z.string().min(1),
  diplomacy: z.array(z.string()),
  press: z.array(z.string()),
})

export const BattleFactsSchema = z.object({
  targetId: z.string().min(1),
  attacker: z.enum(["central", "russia"]),
  defender: z.enum(["central", "russia"]),
  kind: z.enum(["assault", "meeting"]),
  prongs: z.number().int().min(1),
  origins: z.array(z.string().min(1)),
  attackerLoss: z.number().min(0),
  defenderLoss: z.number().min(0),
  encircled: z.boolean(),
  attackerWon: z.boolean(),
  attack: z.number().min(0),
  defense: z.number().min(0),
  ratio: z.number(),
  roll: z.number().int().min(1).max(6),
  launchSupply: z.record(z.string().min(1), z.number()),
  pooledSupply: z.number().nullable(),
})

export const ResolutionSchema = z.object({
  proposal: ProposalSchema,
  status: z.enum(["applied", "rejected"]),
  summary: z.string(),
  battle: BattleFactsSchema.optional(),
})

export const TurnRecordSchema = z.object({
  turn: z.number().int().min(0),
  date: z.string(),
  narration: z.string(),
  diplomacy: z.array(z.string()),
  resolutions: z.array(ResolutionSchema),
  events: z.array(
    z.object({
      event: GameEventSchema,
      status: z.enum(["applied", "rejected"]),
      summary: z.string(),
    }),
  ),
  controlChanges: z.array(
    z.object({
      provinceId: z.string(),
      name: z.string(),
      from: z.enum(["central", "russia"]),
      to: z.enum(["central", "russia"]),
    }),
  ),
  logistics: z.array(z.string()),
  notes: z.array(z.string()),
  gmSource: z.enum(["mock", "llm"]),
  warning: z.string().optional(),
  gmDebug: z.string().optional(),
})

export const PlayerOrderSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("move"),
    unitId: z.string(),
    to: z.string(),
  }),
  z.object({
    type: z.literal("attack"),
    from: z.string(),
    target: z.string(),
    unitIds: z.array(z.string()),
  }),
  z.object({
    type: z.literal("fortify"),
    provinceId: z.string(),
  }),
  z.object({
    type: z.literal("text"),
    text: z.string().max(2000),
  }),
  z.object({
    type: z.literal("recruit"),
    provinceId: z.string(),
    unitKind: z.enum(["infantry", "cavalry", "artillery"]),
  }),
  z.object({
    type: z.literal("cancelRecruit"),
    buildId: z.string(),
  }),
])

export const TurnRequestSchema = z.object({
  state: GameStateSchema,
  orders: z.array(PlayerOrderSchema).max(40),
})

export const NewGameRequestSchema = z
  .object({
    difficulty: z.enum(["easy", "normal", "hard"]).default("normal"),
  })
  .strict()

export const ServerTurnRequestSchema = z
  .object({
    gameId: z.string().regex(/^[a-f0-9]{32}$/),
    expectedTurn: z.number().int().min(0),
    orders: z.array(PlayerOrderSchema).max(40),
  })
  .strict()

export const CampaignQuerySchema = z.object({
  gameId: z.string().regex(/^[a-f0-9]{32}$/),
})

export const AdvisorMessageSchema = z.object({
  role: z.enum(["user", "advisor"]),
  content: z.string().max(2000),
})

/** Phase 2E coach: server loads state by gameId — client must not send GameState. */
export const AdvisorRequestSchema = z
  .object({
    gameId: z.string().regex(/^[a-f0-9]{32}$/),
    expectedTurn: z.number().int().min(0),
    messages: z.array(AdvisorMessageSchema).max(12).default([]),
    queuedOrders: z.array(PlayerOrderSchema).max(40).default([]),
    selectedProvinceId: z.string().max(64).nullable().optional(),
  })
  .strict()

export const TeachLessonIdSchema = z.enum(["converging-lublin", "supply-tradeoff"])

export const TeachVariantSchema = z.enum(["guided", "silent"])

export const TeachDifficultySchema = z.enum(["easy", "normal", "hard"])

export const TeachSessionQuerySchema = z.object({
  lessonId: TeachLessonIdSchema,
  variant: TeachVariantSchema.default("guided"),
  difficulty: TeachDifficultySchema.default("easy"),
  priorAttemptId: z
    .string()
    .regex(/^[a-f0-9]{16}$/)
    .optional(),
})

export const TeachResolveRequestSchema = z
  .object({
    lessonId: TeachLessonIdSchema,
    variant: TeachVariantSchema,
    difficulty: TeachDifficultySchema.default("easy"),
    orders: z.array(PlayerOrderSchema).max(12),
    reasoning: z.string().max(2000).default(""),
    prediction: z.string().max(800),
    selectedProvinceIds: z.array(z.string()).max(20).default([]),
    priorAttemptId: z
      .string()
      .regex(/^[a-f0-9]{16}$/)
      .optional(),
  })
  .strict()

export const TeachHintRequestSchema = z.object({
  lessonId: TeachLessonIdSchema,
  variant: TeachVariantSchema.default("guided"),
  difficulty: TeachDifficultySchema.default("easy"),
  level: z.number().int().min(1).max(3),
})

export const TeachCoachRequestSchema = z
  .object({
    lessonId: TeachLessonIdSchema,
    variant: TeachVariantSchema.default("guided"),
    difficulty: TeachDifficultySchema.default("easy"),
    orders: z.array(PlayerOrderSchema).max(12),
    reasoning: z.string().max(2000).default(""),
    prediction: z.string().max(800).default(""),
    priorAttemptId: z
      .string()
      .regex(/^[a-f0-9]{16}$/)
      .optional(),
  })
  .strict()

export const GM_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["narration", "proposals", "events", "diplomacy"],
  properties: {
    narration: { type: "string" },
    diplomacy: { type: "array", items: { type: "string" } },
    events: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["type", "province"],
        properties: {
          type: {
            type: "string",
            enum: ["partisans", "strike", "epidemic", "breakthrough"],
          },
          province: { type: "string" },
          note: { type: "string" },
        },
      },
    },
    proposals: {
      type: "array",
      items: {
        anyOf: [
          {
            type: "object",
            additionalProperties: false,
            required: ["type", "unit", "to"],
            properties: {
              type: { const: "move" },
              unit: { type: "string" },
              to: { type: "string" },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["type", "from", "target", "units"],
            properties: {
              type: { const: "attack" },
              from: { type: "string" },
              target: { type: "string" },
              units: { type: "array", items: { type: "string" } },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["type", "province"],
            properties: {
              type: { const: "fortify" },
              province: { type: "string" },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["type", "province", "field", "delta", "reason"],
            properties: {
              type: { const: "modify" },
              province: { type: "string" },
              field: { type: "string", enum: ["unrest", "supply"] },
              delta: { type: "number" },
              reason: { type: "string" },
            },
          },
        ],
      },
    },
  },
} as const

/**
 * OpenAI structured outputs (`strict: true`) reject `const` and optional fields.
 * `note` is required and nullable; proposal discriminators are single-value enums.
 * OpenRouter keeps `GM_JSON_SCHEMA` with `strict: false`.
 */
export const OPENAI_GM_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["narration", "proposals", "events", "diplomacy"],
  properties: {
    narration: { type: "string" },
    diplomacy: { type: "array", items: { type: "string" } },
    events: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["type", "province", "note"],
        properties: {
          type: {
            type: "string",
            enum: ["partisans", "strike", "epidemic", "breakthrough"],
          },
          province: { type: "string" },
          note: { type: ["string", "null"] },
        },
      },
    },
    proposals: {
      type: "array",
      items: {
        anyOf: [
          {
            type: "object",
            additionalProperties: false,
            required: ["type", "unit", "to"],
            properties: {
              type: { type: "string", enum: ["move"] },
              unit: { type: "string" },
              to: { type: "string" },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["type", "from", "target", "units"],
            properties: {
              type: { type: "string", enum: ["attack"] },
              from: { type: "string" },
              target: { type: "string" },
              units: { type: "array", items: { type: "string" } },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["type", "province"],
            properties: {
              type: { type: "string", enum: ["fortify"] },
              province: { type: "string" },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["type", "province", "field", "delta", "reason"],
            properties: {
              type: { type: "string", enum: ["modify"] },
              province: { type: "string" },
              field: { type: "string", enum: ["unrest", "supply"] },
              delta: { type: "number" },
              reason: { type: "string" },
            },
          },
        ],
      },
    },
  },
} as const

export const NARRATIVE_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["narration", "diplomacy", "press"],
  properties: {
    narration: { type: "string" },
    diplomacy: { type: "array", items: { type: "string" } },
    press: { type: "array", items: { type: "string" } },
  },
} as const

/** OpenAI structured outputs (`strict: true`) use the same required narrative fields. */
export const OPENAI_NARRATIVE_JSON_SCHEMA = NARRATIVE_JSON_SCHEMA
