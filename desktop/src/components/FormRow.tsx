import { Children, cloneElement, isValidElement, useId, type ReactElement, type ReactNode } from "react";

type ControlProps = { id?: string };

function enhanceControl(children: ReactNode, generatedId: string): { children: ReactNode; controlId?: string } {
  const items = Children.toArray(children);
  if (items.length !== 1) return { children };
  const child = items[0];
  if (!isValidElement<ControlProps>(child) || !["input", "select", "textarea"].includes(String(child.type))) {
    return { children };
  }
  const controlId = child.props.id ?? generatedId;
  return { children: cloneElement(child as ReactElement<ControlProps>, { id: controlId }), controlId };
}

export function FormRow({ label, children }: { label: string; children: ReactNode }) {
  const generatedId = useId();
  const enhanced = enhanceControl(children, generatedId);
  return (
    <div className="form-row">
      <label htmlFor={enhanced.controlId}>{label}</label>
      {enhanced.children}
    </div>
  );
}
