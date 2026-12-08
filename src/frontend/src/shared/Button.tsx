import {
  forwardRef,
  type ButtonHTMLAttributes,
  type CSSProperties,
} from "react";

type Variant = "primary" | "secondary" | "danger" | "ghost" | "header";
type Size = "xs" | "sm" | "md" | "lg";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: Size;
  active?: boolean;
};

const VARIANT_WEIGHT: Record<Variant, string> = {
  primary: "var(--font-weight-semibold)",
  danger: "var(--font-weight-semibold)",
  secondary: "var(--font-weight-medium)",
  header: "var(--font-weight-medium)",
  ghost: "var(--font-weight-regular)",
};

function sizeStyle(size: Size, variant: Variant): CSSProperties {
  if (variant === "ghost") {
    return {
      minHeight: 24,
      padding: 0,
      fontSize: size === "lg" ? "var(--font-size-body)" : "var(--font-size-sm)",
    };
  }
  switch (size) {
    case "xs":
      return {
        height: variant === "header" ? 28 : "var(--control-sm)",
        padding: "0 var(--space-3)",
        fontSize: "var(--font-size-sm)",
      };
    case "sm":
      return {
        height: "var(--control-sm)",
        padding: "0 var(--space-3)",
        fontSize: "var(--font-size-sm)",
      };
    case "md":
      return {
        height: "var(--control-md)",
        padding: "0 var(--space-4)",
        fontSize: "var(--font-size-body)",
      };
    case "lg":
      return {
        height: "var(--control-lg)",
        padding: "0 var(--space-5)",
        fontSize: "var(--font-size-body)",
      };
  }
}

export const Button = forwardRef<HTMLButtonElement, Props>(function Button(
  {
    variant = "primary",
    size = "md",
    active = false,
    children,
    disabled,
    style,
    className,
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      {...rest}
      disabled={disabled}
      aria-pressed={variant === "header" ? active : rest["aria-pressed"]}
      className={
        className
          ? `nd-btn nd-btn--${variant} ${className}`
          : `nd-btn nd-btn--${variant}`
      }
      style={{
        fontWeight: VARIANT_WEIGHT[variant],
        ...sizeStyle(size, variant),
        ...style,
      }}
    >
      {children}
    </button>
  );
});
