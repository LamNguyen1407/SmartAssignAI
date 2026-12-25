import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import * as criteria from "@/services/criterion.service";
import CriteriaPage from "./page";

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "a1" }) }));
afterEach(() => vi.restoreAllMocks());

// jsdom has no layout, so this checks the widths the table asks for. A 1280 px screen leaves it
// 916 px; a wider table puts the delete button out of sight.
it("fits a 1280 px screen with room for the names", async () => {
  vi.spyOn(criteria, "fetchCriteria").mockResolvedValue([]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CriteriaPage />
    </QueryClientProvider>,
  );
  expect(parseInt((await screen.findByRole("table")).style.width)).toBeLessThanOrEqual(916);
  const fixed = [...document.querySelectorAll("col")].map((c) => parseInt(c.style.width) || 0);
  expect(916 - fixed.reduce((sum, w) => sum + w, 0)).toBeGreaterThanOrEqual(300);
});
