import { afterAll, describe, it } from "vitest";
import { RuleTester, type Rule } from "eslint";
import plugin from "../eslint-rules/use-shared-button.mjs";

Object.assign(RuleTester, { afterAll, describe, it });

const tester = new RuleTester({ languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } });
const rule = plugin.rules["use-shared-button"] as unknown as Rule.RuleModule;

tester.run("use-shared-button", rule, {
  valid: [
    { code: "const a = <Button kind=\"main\" className=\"w-full\">Go</Button>;" },
    { code: "const a = <SubmitButton kind=\"secondary\">Go</SubmitButton>;" },
    { code: "const a = <a href=\"/x\" className={buttonClass(\"secondary\", \"grow\")}>Get</a>;" },
    // Words that merely contain "btn" are fine.
    { code: "const a = <div className=\"subtn btnx\" />;" },
    { code: "const s = 'the btnless way';" },
  ],
  invalid: [
    { code: "const a = <button type=\"button\">Go</button>;", errors: [{ messageId: "button" }] },
    { code: "const a = <form action={f}><button>Go</button></form>;", errors: [{ messageId: "button" }] },
    { code: "const a = <a className=\"btn btn-primary\">Go</a>;", errors: [{ messageId: "btn" }] },
    { code: "const quiet = \"btn min-h-11\";", errors: [{ messageId: "btn" }] },
    { code: "const a = <a className={`btn-secondary ${x}`}>Go</a>;", errors: [{ messageId: "btn" }] },
    { code: "const a = <a className={`grow ${x} btn`}>Go</a>;", errors: [{ messageId: "btn" }] },
    { code: "const a = <a className=\"lg:btn-primary\">Go</a>;", errors: [{ messageId: "btn" }] },
  ],
});
