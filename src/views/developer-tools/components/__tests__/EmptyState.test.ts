import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import EmptyState from "@/components/feedback/EmptyState.vue";

describe("EmptyState (observability)", () => {
  describe("rendering", () => {
    it("renders the component", () => {
      const wrapper = mount(EmptyState);
      expect(wrapper.classes()).toContain("text-center");
      expect(wrapper.classes()).toContain("py-6");
    });

    it("renders the default empty-state content when no props are provided", () => {
      const wrapper = mount(EmptyState);
      expect(wrapper.text()).toContain("📭");
      expect(wrapper.find("p.text-sm").exists()).toBe(false);
      expect(wrapper.find("p.text-xs").exists()).toBe(false);
    });

    it("renders custom title and description props", () => {
      const wrapper = mount(EmptyState, {
        props: {
          title: "No data available",
          description: "Try adjusting the current filters",
        },
      });

      expect(wrapper.find("p.text-sm").text()).toBe("No data available");
      expect(wrapper.find("p.text-xs").text()).toBe(
        "Try adjusting the current filters"
      );
    });
  });

  describe("styling", () => {
    it("renders a custom icon prop", () => {
      const wrapper = mount(EmptyState, {
        props: { icon: "🔍" },
      });

      expect(wrapper.text()).toContain("🔍");
    });
  });
});
