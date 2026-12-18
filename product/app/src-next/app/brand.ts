export const BRAND_NAME = "OpenLumind" as const;

export const APP_VERSION: string =
  typeof __APP_VERSION__ === "string" && __APP_VERSION__.length > 0
    ? __APP_VERSION__
    : "0.0.0";

export const FRONTEND_TRACK: string =
  typeof __FRONTEND_TRACK__ === "string" && __FRONTEND_TRACK__.length > 0
    ? __FRONTEND_TRACK__
    : "next";
