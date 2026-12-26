// A plain <button> (type missing or "submit") inside a <form action={...}> can be tapped twice, so the action
// runs twice. A string action ("/api/x") is a native form POST with a full page load, so it is not flagged. Use SubmitButton, which is disabled while the form submits (ADR-0017).
function attr(node, name) {
  return node.attributes.find((a) => a.type === "JSXAttribute" && a.name.name === name);
}

function isServerAction(a) {
  if (!a) return false;
  return !(a.value?.type === "Literal" && typeof a.value.value === "string");
}

const rule = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      plain: "Use SubmitButton from '@/components/submit-button' instead of a plain <button> in a form with an action: it is disabled while the form submits, so a double tap sends one request.",
    },
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "button") return;
        const type = attr(node, "type");
        if (type) {
          const v = type.value;
          const literal = v?.type === "Literal" ? v : v?.type === "JSXExpressionContainer" && v.expression.type === "Literal" ? v.expression : null;
          if (literal && literal.value !== "submit") return;
        }
        for (let p = node.parent.parent; p; p = p.parent) {
          if (p.type === "JSXElement" && p.openingElement.name.type === "JSXIdentifier" && p.openingElement.name.name === "form"
            && isServerAction(attr(p.openingElement, "action"))) {
            context.report({ node, messageId: "plain" });
            return;
          }
        }
      },
    };
  },
};

const plugin = { rules: { "no-plain-button-in-action-form": rule } };
export default plugin;
