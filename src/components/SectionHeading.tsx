/**
 * Section headings (Discover): the app's text face, semibold and slightly tightened, lowercase like
 * the rest of PLAI's voice. "PLAI" keeps the logo's pink AI.
 */
const SectionHeading = ({ children, className = "" }: { children: string; className?: string }) => {
  const parts = children.split("PLAI");
  return (
    <h3 className={`mb-0.5 text-[17px] font-semibold leading-snug tracking-[-0.01em] text-foreground ${className}`}>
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
