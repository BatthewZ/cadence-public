import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import prettier from "eslint-config-prettier";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import simpleImportSort from "eslint-plugin-simple-import-sort";
import ts from "typescript";
import tseslint from "typescript-eslint";

const pagesImport = {
  regex: "(^|/)pages/",
  message: "Only App.tsx and pages may import a page: move the shared piece to its feature.",
};
const appStateImport = {
  regex: "(^|/)(contexts|lib/(api|auth|offline|pwa|query-client|query-keys))(/|$)",
  message:
    "A primitive knows nothing of app state or the API: take it as a prop, or move to a feature.",
};
const featureImport = {
  regex:
    "^(@/web/components/|(\\.\\./)+(components/)?)(?!\\.\\.|(ui|layout|form|animation|hooks|lib|util|contexts|pages)(/|$))",
  message: "A primitive may import only other primitives: move this component to its feature.",
};
const dynamicPageImport = {
  selector: "ImportExpression[source.value=/(^|\\u002F)pages\\u002F/]",
  message: pagesImport.message,
};

const importGraphs = new WeakMap();

function isRuntimeImport(statement) {
  if (ts.isExportDeclaration(statement)) {
    return Boolean(statement.moduleSpecifier) && !statement.isTypeOnly;
  }
  if (!ts.isImportDeclaration(statement)) return false;
  const clause = statement.importClause;
  if (!clause) return true;
  if (clause.isTypeOnly) return false;
  if (clause.name || !clause.namedBindings || !ts.isNamedImports(clause.namedBindings)) return true;
  return clause.namedBindings.elements.some((element) => !element.isTypeOnly);
}

function runtimeImportsOf(program, sourceFile) {
  if (!importGraphs.has(program)) importGraphs.set(program, new Map());
  const graph = importGraphs.get(program);
  if (!graph.has(sourceFile)) {
    const checker = program.getTypeChecker();
    const targets = sourceFile.statements.filter(isRuntimeImport).flatMap((statement) => {
      const target = checker.getSymbolAtLocation(statement.moduleSpecifier)?.valueDeclaration;
      const isOwnFile =
        target && ts.isSourceFile(target) && !target.fileName.includes("/node_modules/");
      return isOwnFile ? [{ start: statement.getStart(sourceFile), target }] : [];
    });
    graph.set(sourceFile, targets);
  }
  return graph.get(sourceFile);
}

function findImportPath(program, from, to, visited = new Set()) {
  if (from === to) return [from];
  if (visited.has(from)) return null;
  visited.add(from);
  for (const { target } of runtimeImportsOf(program, from)) {
    const rest = findImportPath(program, target, to, visited);
    if (rest) return [from, ...rest];
  }
  return null;
}

const noImportCycle = {
  meta: {
    type: "problem",
    schema: [],
    messages: { cycle: "Import cycle: {{path}}" },
  },
  create(context) {
    const { program, esTreeNodeToTSNodeMap } = context.sourceCode.parserServices;
    return {
      Program(node) {
        const sourceFile = esTreeNodeToTSNodeMap.get(node);
        for (const { start, target } of runtimeImportsOf(program, sourceFile)) {
          const path = findImportPath(program, target, sourceFile);
          if (!path) continue;
          context.report({
            loc: context.sourceCode.getLocFromIndex(start),
            messageId: "cycle",
            data: {
              path: [sourceFile, ...path]
                .map((file) => file.fileName.split("/src/").pop())
                .join(" -> "),
            },
          });
        }
      },
    };
  },
};

const WRITE_THROUGH_DEFINITION =
  "Define this write in src/web/lib/writes with defineWrite and call it through useWrite";

const noDirectApiWrite = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      direct: `${WRITE_THROUGH_DEFINITION}: sent directly it can overtake a queued change. If it only works online, add this module to ONLINE_ONLY_WRITES.`,
    },
  },
  create(context) {
    const report = (node) => context.report({ node, messageId: "direct" });
    return {
      "MemberExpression[object.name='api'][property.name=/^(post|put|patch|delete)$/]": report,
      "CallExpression[callee.name='api'] > ObjectExpression > Property[key.name='method']": report,
      "MemberExpression[object.name='api'][computed=true]": report,
      "VariableDeclarator[init.name='api']": report,
      "ImportSpecifier[imported.name='api'][local.name!='api']": report,
    };
  },
};

const noDirectSendWrite = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      direct: `${WRITE_THROUGH_DEFINITION}, so every cached copy changes together and a refusal undoes only itself.`,
    },
  },
  create(context) {
    return {
      "ImportSpecifier[imported.name=/^sendWrites?$/]"(node) {
        context.report({ node, messageId: "direct" });
      },
    };
  },
};

const ONLINE_ONLY_WRITES = [
  "src/web/components/project/CreateProjectDialog.tsx",
  "src/web/components/project/ImportIcsDialog.tsx",
  "src/web/hooks/use-file-upload.ts",
  "src/web/hooks/use-invitation-actions.ts",
  "src/web/hooks/use-notification-mutations.ts",
  "src/web/hooks/use-task-attachments.ts",
  "src/web/hooks/use-webhooks.ts",
  "src/web/lib/writes/covers.ts",
  "src/web/lib/writes/duplicate-tasks.ts",
  "src/web/lib/writes/projects-online.ts",
  "src/web/lib/writes/workspaces-online.ts",
  "src/web/pages/AcceptTerms/AcceptTerms.tsx",
  "src/web/pages/InviteAccept/InviteAccept.tsx",
  "src/web/pages/ProjectSettings/components/MembersTab.tsx",
  "src/web/pages/Projects/components/DuplicateProjectDialog.tsx",
  "src/web/pages/Settings/components/CalendarFeedSection.tsx",
  "src/web/pages/Workspaces/components/CreateWorkspaceDialog.tsx",
  "src/web/pages/WorkspaceSettings/components/ApiTokensTab.tsx",
  "src/web/pages/WorkspaceSettings/components/MemberPermissionsCard.tsx",
  "src/web/pages/WorkspaceSettings/WorkspaceData.tsx",
  "src/web/pages/WorkspaceSettings/WorkspaceMembers.tsx",
];

const WRITE_TRANSPORT = ["src/web/lib/api/client.ts", "src/web/lib/offline/**"];

export default defineConfig([
  globalIgnores(["dist/", "node_modules/", ".wrangler/", "migrations/"]),

  // Base recommended rules for all TS/JS files in src/
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },

  // Import sorting for all source files
  {
    plugins: { "simple-import-sort": simpleImportSort },
    rules: {
      "simple-import-sort/imports": "error",
      "simple-import-sort/exports": "error",
    },
  },

  // React rules scoped to frontend files
  {
    files: ["src/web/**/*.{ts,tsx}"],
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
    },
  },

  {
    files: ["src/web/**/*.{ts,tsx}"],
    plugins: {
      local: {
        rules: {
          "no-import-cycle": noImportCycle,
          "no-direct-api-write": noDirectApiWrite,
          "no-direct-send-write": noDirectSendWrite,
        },
      },
    },
    rules: { "local/no-import-cycle": "error" },
  },
  {
    files: ["src/web/**/*.{ts,tsx}"],
    ignores: ["src/web/**/*.test.{ts,tsx}", ...WRITE_TRANSPORT, ...ONLINE_ONLY_WRITES],
    rules: { "local/no-direct-api-write": "error" },
  },
  {
    files: ["src/web/**/*.{ts,tsx}"],
    ignores: ["src/web/**/*.test.{ts,tsx}", ...WRITE_TRANSPORT, "src/web/lib/writes/**"],
    rules: { "local/no-direct-send-write": "error" },
  },
  {
    files: ["src/web/**/*.{ts,tsx}"],
    ignores: ["src/web/App.tsx", "src/web/pages/**"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [pagesImport] }],
      "no-restricted-syntax": ["error", dynamicPageImport],
    },
  },
  {
    files: ["src/web/components/{ui,layout,form,animation}/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [pagesImport, appStateImport, featureImport] },
      ],
    },
  },

  {
    files: ["src/api/**/*.ts"],
    ignores: [
      "src/api/**/*.test.ts",
      "src/api/lib/log-path.ts",
      "src/api/lib/telemetry/console.ts",
      "src/api/lib/email/console.ts",
    ],
    rules: {
      "no-restricted-globals": [
        "error",
        {
          globals: [
            {
              name: "console",
              message:
                "Use logError, logWarning or logInfo from src/api/lib/log-path.ts: they keep credentials and query values out of the logs.",
            },
          ],
          checkGlobalObject: true,
        },
      ],
    },
  },

  // Compound component files export multiple components from one file by design
  // (e.g. `Object.assign(Root, { Trigger, Content })`). Fast Refresh can't statically
  // recognise that namespaced shape as a component, so the rule flags every
  // sub-component. Splitting them would break the compound API (`Popover.Trigger`),
  // so the rule is disabled here. Fast Refresh is a dev-only HMR optimisation with
  // no production impact.
  {
    files: [
      "src/web/components/ui/Accordion.tsx",
      "src/web/components/ui/AppShell.tsx",
      "src/web/components/ui/Breadcrumbs.tsx",
      "src/web/components/ui/DropdownMenu.tsx",
      "src/web/components/ui/Popover.tsx",
      "src/web/components/ui/ProgressBar.tsx",
      "src/web/components/ui/StatCard.tsx",
      "src/web/components/ui/Table.tsx",
      "src/web/components/ui/Tabs.tsx",
      "src/web/components/ui/ToastContext.tsx",
    ],
    rules: {
      "react-refresh/only-export-components": "off",
    },
  },
  {
    files: ["src/web/contexts/ProjectContext.tsx", "src/web/contexts/ThemeControlContext.tsx"],
    rules: {
      "react-refresh/only-export-components": "off",
    },
  },

  // Root config files — no type-checked rules
  {
    files: ["*.config.{js,ts}"],
    ...tseslint.configs.disableTypeChecked,
  },

  // Prettier last to disable conflicting rules
  prettier,
]);
