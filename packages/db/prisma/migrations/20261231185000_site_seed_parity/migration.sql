-- Parity between the seeded site catalog and what is published in production:
-- older releases seeded the command-center module with a shorter description/category inside the plan snapshots.
UPDATE "SaaSModule"
SET "description" = 'Centralização executiva e operacional de todos os módulos, indicadores, alertas, pendências, integrações e inteligências do RM Restaurant',
    "category" = 'Gestão e Inteligência',
    "icon" = '🛰️',
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'command-center'
  AND "description" = 'Central de comando: indicadores, alertas, pendências, bancário, fiscal, integrações e IA em um só painel';

UPDATE "SiteSetting"
SET "value" = "value" - 'description',
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "key" = 'seo'
  AND "value"->>'description' = '';

UPDATE "PlanPublication" p
SET "snapshot" = jsonb_set(p."snapshot", '{modules}', s.modules)
FROM (
  SELECT pub."id",
         jsonb_agg(
           CASE
             WHEN m->>'key' = 'command-center'
              AND m->>'description' = 'Central de comando: indicadores, alertas, pendências, bancário, fiscal, integrações e IA em um só painel'
               THEN jsonb_set(jsonb_set(m, '{description}', to_jsonb('Centralização executiva e operacional de todos os módulos, indicadores, alertas, pendências, integrações e inteligências do RM Restaurant'::text)), '{category}', to_jsonb('Gestão e Inteligência'::text))
             ELSE m
           END ORDER BY m->>'key' COLLATE "C"
         ) AS modules
  FROM "PlanPublication" pub
  CROSS JOIN LATERAL jsonb_array_elements(pub."snapshot"->'modules') AS m
  WHERE jsonb_typeof(pub."snapshot"->'modules') = 'array'
  GROUP BY pub."id"
) s
WHERE p."id" = s."id";
