import { colorFor } from "@/lib/nameColor";

/** Round avatar with the first letter: rooms in the app gradient, people tinted in their name colour. */
export default function ChatAvatar({
  title,
  dm,
  seed,
  size = "md",
}: {
  title: string;
  dm: boolean;
  /** Stable id for the colour (account or chat). */
  seed: string;
  size?: "md" | "lg";
}) {
  const letter = Array.from(title.trim())[0] ?? "#";
  const dims = size === "lg" ? "h-12 w-12 text-[19px]" : "h-9 w-9 text-[15px]";
  return (
    <div
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold uppercase ${dims} ${
        dm ? "" : "bg-gradient-to-br from-[#3a9bff] to-[#5e5ce6] text-white"
      }`}
      // Light palette colours: tinted background + coloured letter keeps the contrast readable.
      style={dm ? { backgroundColor: `${colorFor(seed)}2e`, color: colorFor(seed) } : undefined}
    >
      {letter}
    </div>
  );
}
