// `classNames` of a Card whose controls go below its title on a phone, not over it.
export const STACKED_HEADER = {
  header:
    "max-md:!py-3 max-md:[&>div]:!flex-col max-md:[&>div]:!items-start max-md:[&>div]:gap-2",
  extra: "max-md:!ms-0",
};

// `classNames` of a Card whose title may be longer than a phone is wide.
export const WRAPPED_TITLE = { title: "!whitespace-normal break-words !py-3" };
