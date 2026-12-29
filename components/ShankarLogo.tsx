/**
 * Original geometric brand mark for ShankarGPT ("Think beyond answers").
 * A restrained terracotta monogram built around an open compass/horizon arc,
 * designed to sit naturally inside warm editorial surfaces.
 */
export default function ShankarLogo({
  size = 28,
  variant = "filled",
  className = "",
}: {
  size?: number;
  variant?: "filled" | "mark";
  className?: string;
}) {
  if (variant === "mark") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden="true"
      >
        <path
          d="M21.8 10.2C20.4 8.7 18.4 7.8 16.1 7.8C12.2 7.8 9.6 9.9 9.6 12.7C9.6 15.6 12.1 16.7 16.2 17.5C20.2 18.3 22.4 19.5 22.4 22.2C22.4 25 19.7 27.1 15.6 27.1C12.9 27.1 10.6 26.1 9.1 24.4"
          stroke="currentColor"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
        <circle cx="22.8" cy="9.2" r="2.1" fill="currentColor" />
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="36" height="36" rx="9" fill="#C66B4E" />
      <path
        d="M23.2 12.2C21.8 10.8 19.9 10 17.7 10C14.1 10 11.8 11.8 11.8 14.3C11.8 16.9 14.1 17.9 17.9 18.6C21.6 19.3 23.6 20.4 23.6 22.8C23.6 25.3 21.1 27.2 17.4 27.2C14.9 27.2 12.9 26.3 11.5 24.8"
        stroke="#FFFEFC"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <circle cx="24.2" cy="11.2" r="2" fill="#F3E5DE" />
    </svg>
  );
}
