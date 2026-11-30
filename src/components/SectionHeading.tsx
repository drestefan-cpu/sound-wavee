/**
 * Section headings in the logo's style: PLAI's display face in capitals, small and tight, with
 * "PLAI" written like the logo (pink AI). Used for Discover's sections.
 */
const SectionHeading = ({ children, className = "" }: { children: string; className?: string }) => {
  const parts = children.toUpperCase().split("PLAI");
  return (
    <h3 className={`mb-1 font-display text-[15px] leading-tight tracking-[0.01em] text-foreground ${className}`}>
      {parts.map((p, i) => (
        <span key={i}>
          {p}
          {i < parts.length - 1 && (
            <>
              PL<span className="text-primary">AI</span>
            </>
          )}
        </span>
      ))}
    </h3>
  );
};

export default SectionHeading;
