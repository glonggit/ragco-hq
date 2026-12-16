import { describe, expect, it } from "vitest";
import { guessPresenter, planWebinars, webinarTitle } from "./webinars-import";

const suppliers = [
  { id: "dixon", name: "Dixon", kind: "supplier" },
  { id: "ab", name: "American Biltrite", kind: "supplier" },
  { id: "abr", name: "American Braiding", kind: "supplier" },
  { id: "3s", name: "3S Gasket", kind: "supplier" },
  { id: "conti", name: "Continental ContiTech", kind: "supplier" },
  { id: "ragco", name: "Ragco", kind: "general" },
];

describe("webinars import", () => {
  it("titles recordings", () => {
    expect(webinarTitle("Continental Webinar.mp4")).toBe("Continental");
    expect(webinarTitle("3S Virtual Tour.mp4")).toBe("3S Virtual Tour");
  });
  it("guesses presenters, and stays out of it when unsure", () => {
    expect(guessPresenter("Dixon Agreement & PTFE Joint Sealant Meeting", suppliers)).toBe("dixon");
    expect(guessPresenter("American Biltrite", suppliers)).toBe("ab");
    expect(guessPresenter("Data Center Sealing Solutions by 3SGasket", suppliers)).toBeNull();
    expect(guessPresenter("3S Virtual Tour", suppliers)).toBe("3s");
    expect(guessPresenter("Continental", suppliers)).toBe("conti");
    expect(guessPresenter("American Something", suppliers)).toBeNull();
    expect(guessPresenter("Ragco Annual Meeting", suppliers)).toBeNull();
    expect(guessPresenter("Polymer Engineering", [...suppliers, { id: "pi", name: "Polymer Industries", kind: "supplier" }])).toBeNull();
    expect(guessPresenter("Gasket Resources", [...suppliers, { id: "gr", name: "Gasket Resources (Durlon)", kind: "supplier" }])).toBe("gr");
    expect(guessPresenter("LOCTITE", [...suppliers, { id: "hl", name: "Henkel Loctite", kind: "supplier" }])).toBe("hl");
  });
  it("separates recordings from other files", () => {
    const { videos, other } = planWebinars(
      [
        { path: "RAGCO/Webinars/Beltservice.mp4", size: 1 },
        { path: "RAGCO/Webinars/Kuriyama Webinar Presentation.pdf", size: 1 },
        { path: "RAGCO/Webinars/.DS_Store", size: 1 },
      ],
      suppliers,
    );
    expect(videos.map((v) => v.title)).toEqual(["Beltservice"]);
    expect(other.map((o) => o.path)).toEqual(["RAGCO/Webinars/Kuriyama Webinar Presentation.pdf"]);
  });
});
