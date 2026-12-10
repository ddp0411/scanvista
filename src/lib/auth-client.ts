"use client";
import { createAuthClient } from "better-auth/react";

// Same origin as the page, so it works on any LAN IP or hostname.
export const authClient = createAuthClient();
