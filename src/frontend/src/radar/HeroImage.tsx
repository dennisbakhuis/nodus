import { Icon } from "../shared/Icon";

type Props = {
  heroImageId: string | null | undefined;
  altText?: string;
  height?: number | string;
};

export function HeroImage({
  heroImageId,
  altText = "Technology hero image",
  height = 140,
}: Props) {
  if (!heroImageId) {
    return (
      <div
        style={{
          width: "100%",
          height,
          background: "var(--neutral-tint-strong)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
        aria-label="No hero image available"
        role="img"
        data-testid="hero-image-placeholder"
      >
        <Icon
          name="image"
          size={32}
          style={{ color: "var(--neutral-rule-control)" }}
        />
      </div>
    );
  }

  return (
    <img
      src={`/api/media/${heroImageId}`}
      alt={altText}
      style={{
        width: "100%",
        height,
        objectFit: "cover",
        flexShrink: 0,
        display: "block",
      }}
      onError={(e) => {
        const target = e.currentTarget;
        target.style.display = "none";
        const placeholder = document.createElement("div");
        placeholder.style.cssText =
          "width:100%;height:140px;background:var(--neutral-tint-strong);";
        target.parentElement?.appendChild(placeholder);
      }}
      data-testid="hero-image"
    />
  );
}
