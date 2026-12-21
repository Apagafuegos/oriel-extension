import { describe, expect, it } from "vitest";
import { setSplitCode, setValues } from "@/src/engine/set-value.ts";
import type { FieldKind } from "@/src/protocol/kinds.ts";
import { $, render } from "./support/page.ts";

const setValue = async (field: HTMLElement, value: string, kind: FieldKind) =>
  (await setValues([{ field, value, kind }], async () => null))[0];
const SECRET = "pä$$ wörd-1.2";

/** Records which events the page sees. */
function record(field: HTMLElement): string[] {
  const seen: string[] = [];
  for (const type of ["focus", "beforeinput", "input", "change", "blur"]) {
    field.addEventListener(type, () => {
      if (seen.at(-1) !== type) seen.push(type);
    });
  }
  return seen;
}

describe("strategies", () => {
  it("sets a plain field and reports it like a user's entry", async () => {
    render('<input id="a" type="password">');
    const seen = record($("#a"));
    expect(await setValue($("#a"), SECRET, "currentPassword")).toBeNull();
    expect($("#a").value).toBe(SECRET);
    expect(seen).toEqual(["focus", "input", "change", "blur"]);
  });

  it("updates state that recognizes changes with its own value property, as in React", async () => {
    render('<input id="a">');
    const field = $("#a");
    let state = "";
    let tracked = field.value;
    const own = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    Object.defineProperty(field, "value", {
      configurable: true,
      get: () => own?.get?.call(field),
      set: (value: string) => {
        tracked = value;
        own?.set?.call(field, value);
      },
    });
    field.addEventListener("input", () => {
      if (field.value !== tracked) state = tracked = own?.get?.call(field);
      // A controlled input always shows the state after an event.
      queueMicrotask(() => own?.set?.call(field, state));
    });
    expect(await setValue(field, "jane", "username")).toBeNull();
    expect([state, field.value]).toEqual(["jane", "jane"]);
  });

  it("reaches listeners outside a shadow root", async () => {
    render('<x-a id="h"><template shadowrootmode="open"><input id="a"></template></x-a>');
    const values: string[] = [];
    $("#h").addEventListener("input", () => values.push($("#h >>> #a").value));
    expect(await setValue($("#h >>> #a"), "jane", "username")).toBeNull();
    expect(values).toEqual(["jane"]);
  });

  it("inserts text where only trusted events count", async () => {
    render('<input id="a">');
    let accepted = "";
    $("#a").addEventListener("input", (event) => {
      if (event.isTrusted) accepted = $("#a").value;
      else $("#a").value = accepted;
    });
    expect(await setValue($("#a"), SECRET, "currentPassword")).toBeNull();
    expect([accepted, $("#a").value]).toEqual([SECRET, SECRET]);
  });

  it("types where a field expects one character at a time", async () => {
    render('<input id="a">');
    let digits = "";
    $("#a").addEventListener("input", (event) => {
      const { data, inputType } = event as InputEvent;
      if (inputType === "deleteContentBackward") digits = "";
      else if (!event.isTrusted && data?.length === 1) digits += data;
      $("#a").value = digits.replace(/(\d{4})(?=\d)/g, "$1 ");
    });
    expect(await setValue($("#a"), "4111111111111111", "cardNumber")).toBeNull();
    expect($("#a").value).toBe("4111 1111 1111 1111");
  });

  it("commits forms that listen only when the field is left", async () => {
    render('<input id="a">');
    let state = "";
    $("#a").addEventListener("blur", () => {
      state = $("#a").value;
    });
    expect(await setValue($("#a"), "jane", "username")).toBeNull();
    expect(state).toBe("jane");
  });

  it("reports a field that refuses every strategy", async () => {
    render('<input id="a">');
    $("#a").addEventListener("input", () => {
      $("#a").value = "";
    });
    expect(await setValue($("#a"), "jane", "username")).toBe("ValueRejected");
  });

  it("reports a field that clears itself when it is left", async () => {
    render('<input id="a">');
    $("#a").addEventListener("blur", () => {
      $("#a").value = "";
    });
    expect(await setValue($("#a"), "jane", "username")).toBe("ValueRejected");
  });

  it("reports a field that disappears while it is filled", async () => {
    render('<input id="a">');
    const field = $("#a");
    field.addEventListener("input", () => field.replaceWith(field.cloneNode()));
    expect(await setValue(field, "jane", "username")).toBe("FieldGone");
  });
});

describe("several fields", () => {
  it("gives all of them their value before it waits for the page", async () => {
    render('<input id="a"><input id="p" type="password">');
    const frames: number[] = [];
    let frame = 0;
    const count = () => {
      frame++;
      if (frames.length < 2) requestAnimationFrame(count);
    };
    requestAnimationFrame(count);
    for (const it of ["#a", "#p"]) $(it).addEventListener("change", () => frames.push(frame));
    const writes = [
      { field: $("#a"), value: "jane", kind: "username" },
      { field: $("#p"), value: SECRET, kind: "currentPassword" },
    ] as const;
    expect(await setValues(writes, async () => null)).toEqual([null, null]);
    expect(frames).toEqual([0, 0]);
  });

  it("asks before every attempt, and stops when the answer changes", async () => {
    render('<input id="a"><input id="p">');
    $("#a").addEventListener("input", () => {
      $("#a").value = "";
    });
    let asked = 0;
    const gate = async (field: HTMLElement) => {
      if (field.id === "p") return "NotVisible" as const;
      return ++asked > 1 ? ("Disabled" as const) : null;
    };
    const writes = ["#a", "#p"].map((it) => ({
      ...{ field: $(it), value: "jane", kind: "username" as const },
    }));
    expect(await setValues(writes, gate)).toEqual(["Disabled", "NotVisible"]);
    expect($("#p").value).toBe("");
  });
});

describe("limits", () => {
  it("does not shorten a password, and leaves the field alone", async () => {
    render('<input id="a" type="password" maxlength="16">');
    const seen = record($("#a"));
    expect(await setValue($("#a"), "x".repeat(24), "currentPassword")).toBe("TooLong");
    expect([$("#a").value, seen]).toEqual(["", []]);
    expect(await setValue($("#a"), "x".repeat(16), "currentPassword")).toBeNull();
  });

  it("accepts formatting of numbers but no change of a password", async () => {
    render('<input id="a">');
    $("#a").addEventListener("input", () => {
      $("#a").value = $("#a").value.replaceAll("-", "");
    });
    expect(await setValue($("#a"), "12-34", "phone")).toBeNull();
    expect(await setValue($("#a"), "12-34", "currentPassword")).toBe("ValueRejected");
  });
});

describe("editable regions", () => {
  it("fills them and replaces what was there", async () => {
    render('<div id="a" contenteditable>old <b>text</b></div>');
    const types: string[] = [];
    $("#a").addEventListener("input", (event) => types.push((event as InputEvent).inputType));
    expect(await setValue($("#a"), "jane doe", "fullName")).toBeNull();
    expect($("#a").textContent?.trim()).toBe("jane doe");
    expect(types).toContain("insertText");
  });

  it("does not interpret markup", async () => {
    render('<div id="a" contenteditable></div>');
    await setValue($("#a"), "<img src=x>", "username");
    expect($("#a").querySelector("img")).toBeNull();
    expect($("#a").textContent).toBe("<img src=x>");
  });
});

describe("codes in separate boxes", () => {
  const boxes = () => [...document.querySelectorAll("input")];
  it("puts one digit into each, also when the page moves the focus", async () => {
    render(`<form>${'<input maxlength="1">'.repeat(6)}</form>`);
    let completed = "";
    for (const [index, box] of boxes().entries()) {
      box.addEventListener("input", () => {
        (boxes()[index + 1] ?? box).focus();
        const code = boxes().map((it) => it.value);
        if (code.every(Boolean)) completed = code.join("");
      });
    }
    expect(await setSplitCode(boxes(), "012 345")).toBeNull();
    expect(completed).toBe("012345");
  });

  it("types into boxes that react to keys", async () => {
    render('<input maxlength="1">'.repeat(4));
    for (const box of boxes()) {
      box.addEventListener("input", (event) => {
        if ((event as InputEvent).inputType !== "insertText") box.value = "";
      });
    }
    expect(await setSplitCode(boxes(), "9876")).toBeNull();
    expect(boxes().map(({ value }) => value)).toEqual(["9", "8", "7", "6"]);
  });

  it("accepts that the page takes the boxes away after the last digit", async () => {
    render(`<form id="f">${'<input maxlength="1">'.repeat(4)}</form>`);
    boxes()[3]?.addEventListener("input", () => $("#f").remove());
    expect(await setSplitCode(boxes(), "9876")).toBeNull();
  });

  it("fills nothing when the length differs", async () => {
    render('<input maxlength="1">'.repeat(4));
    expect(await setSplitCode(boxes(), "123456")).toBe("TooLong");
    expect(boxes().map(({ value }) => value)).toEqual(["", "", "", ""]);
  });
});

describe("lists", () => {
  const list = (...options: string[]) =>
    render(
      `<select id="a"><option value="">Choose</option>${options
        .map((it) => {
          const [value, text] = it.split("|");
          return text === undefined
            ? `<option>${value}</option>`
            : `<option value="${value}">${text}</option>`;
        })
        .join("")}</select>`,
    );
  const choose = async (kind: FieldKind, value: string) => {
    const reason = await setValue($("#a"), value, kind);
    const { selectedIndex, options } = $<HTMLSelectElement>("#a");
    return reason ?? options[selectedIndex]?.text;
  };

  it.each([
    ["names", ["1|January", "2|February", "3|March"], "March"],
    ["numbers and names", ["01|01 - Jan", "02|02 - Feb", "03|03 - Mar"], "03 - Mar"],
    ["values that count from 0", ["0|January", "1|February", "2|March", "3|April"], "March"],
    ["plain numbers", ["1", "2", "3"], "3"],
    ["opaque values", ["m1|Januar", "m2|Februar", "m3|März"], "März"],
    ["Russian dates", ["1|января", "2|февраля", "3|марта"], "марта"],
    ["Japanese", ["1|1月", "2|2月", "3|3月"], "3月"],
    ["Korean", ["1|1월", "2|2월", "3|3월"], "3월"],
  ])("finds the month 03 among %s", async (_, options, expected) => {
    list(...options);
    let changes = 0;
    $("#a").addEventListener("change", () => changes++);
    expect(await choose("cardExpMonth", "03")).toBe(expected);
    expect(changes).toBe(1);
  });

  it("reads every month name of all 13 languages as the right month", async () => {
    for (const locale of [
      ...["en", "es", "fr", "pt", "it", "de", "nl", "pl", "ru", "tr", "ja", "zh", "ko"],
    ]) {
      for (const style of ["long", "short"] as const) {
        const format = new Intl.DateTimeFormat(locale, { month: style, timeZone: "UTC" });
        const names = Array.from({ length: 12 }, (_, month) =>
          format.format(Date.UTC(2024, month)),
        );
        list(...names.map((name, index) => `x${index}|${name}`));
        const { chooseOption } = await import("@/src/engine/options.ts");
        for (const [index, name] of names.entries()) {
          const month = String(index + 1).padStart(2, "0");
          const option = chooseOption($<HTMLSelectElement>("#a"), month, "cardExpMonth");
          expect(option?.text, `${locale} ${style} ${month}`).toBe(name);
        }
      }
    }
  });

  it("finds years with two and four digits", async () => {
    list("26", "27", "28");
    expect(await choose("cardExpYear", "2027")).toBe("27");
    list("2026", "2027", "2028");
    expect(await choose("cardExpYear", "27")).toBe("2027");
  });

  it("finds a country by code and by its name in another language", async () => {
    list("DE|Germany", "ES|Spain");
    expect(await choose("country", "ES")).toBe("Spain");
    list("1|Deutschland", "2|Spanien");
    expect(await choose("country", "ES")).toBe("Spanien");
    expect(await choose("country", "Deutschland")).toBe("Deutschland");
  });

  it.each([
    ["no option fits", ["01|January", "02|February"]],
    ["two options fit", ["3|March", "03|03"]],
  ])("chooses nothing when %s", async (_, options) => {
    list(...options);
    expect(await choose("cardExpMonth", "03")).toBe("NoUniqueOption");
    expect($<HTMLSelectElement>("#a").selectedIndex).toBe(0);
  });

  it("does not choose a disabled option", async () => {
    render('<select id="a"><option>Choose</option><option disabled>Spain</option></select>');
    expect(await choose("country", "ES")).toBe("NoUniqueOption");
  });
});
