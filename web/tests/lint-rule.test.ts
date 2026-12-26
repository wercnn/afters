import { afterAll, describe, it } from "vitest";
import { RuleTester, type Rule } from "eslint";
import plugin from "../eslint-rules/no-plain-button-in-action-form.mjs";

Object.assign(RuleTester, { afterAll, describe, it });

const tester = new RuleTester({ languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } });
const rule = plugin.rules["no-plain-button-in-action-form"] as unknown as Rule.RuleModule;

tester.run("no-plain-button-in-action-form", rule, {
  valid: [
    { code: "const a = <form action={f}><SubmitButton className=''>Go</SubmitButton></form>;" },
    { code: "const a = <form action={f}><button type=\"button\">Cancel</button></form>;" },
    { code: "const a = <form onSubmit={f}><button>Go</button></form>;" },
    { code: "const a = <form><button>Go</button></form>;" },
    { code: "const a = <div><button>Go</button></div>;" },
    { code: "const a = <button>Go</button>;" },
    { code: "const a = <form method=\"post\" action=\"/api/x\"><button type=\"submit\">Go</button></form>;" },
  ],
  invalid: [
    { code: "const a = <form action={f}><button>Go</button></form>;", errors: [{ messageId: "plain" }] },
    { code: "const a = <form action={f}><button type=\"submit\">Go</button></form>;", errors: [{ messageId: "plain" }] },
    { code: "const a = <form action={f}><div><p><button className='x'>Go</button></p></div></form>;", errors: [{ messageId: "plain" }] },
    { code: "const a = <form action={f}>{ok && <button>Go</button>}</form>;", errors: [{ messageId: "plain" }] },
  ],
});
