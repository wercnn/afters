// Every button gets its look from web/components/button.tsx (1.8x, owner decision B; docs/design.md "Buttons"). So
// outside that file (and submit-button.tsx, which builds on it) a plain <button> or a hand-written `btn` class is an
// error: use Button, ButtonLink, SubmitButton or buttonClass(kind) instead, adding a kind there if none fits.
const BTN = /(^|[\s:])btn(-[a-z]+)?(\s|$)/; // also Tailwind variants, e.g. lg:btn-primary

const rule = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      button: "Use Button (or SubmitButton in an action form) from '@/components/button' instead of a plain <button>, so every button gets its look from one place.",
      btn: "Don't write `btn` classes by hand: use a kind from '@/components/button' (Button, ButtonLink or buttonClass), adding one there if none fits.",
    },
  },
  create(context) {
    const check = (node, text) => { if (BTN.test(text)) context.report({ node, messageId: "btn" }); };
    return {
      JSXOpeningElement(node) {
        if (node.name.type === "JSXIdentifier" && node.name.name === "button") context.report({ node, messageId: "button" });
      },
      Literal(node) { if (typeof node.value === "string") check(node, node.value); },
      TemplateElement(node) { check(node, node.value.cooked ?? node.value.raw); },
      JSXText() {},
    };
  },
};

const plugin = { rules: { "use-shared-button": rule } };
export default plugin;
