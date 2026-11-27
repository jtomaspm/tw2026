// ==UserScript==
// @name         Loot Assistant Fast
// @description  Loot Assistant Fast Micro-Farm. Enable - Include reports from villages you are currently attacking.
// @version      1.0.0
// @author       PopAndBoom
// @include      https://*.tribalwars.*/*screen=am_farm*
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @connect      localhost
// @connect      127.0.0.1
// @connect      192.168.1.68
// ==/UserScript==

const CONFIG = {
    backend_url: "http://localhost:5080",
    debug: false,
    ignored_villages: new Set([
        //"517|543",
        //"528|544",
        //"527|545",
        //"525|549",
        //"515|546",
    ]),
  //NAME                    | MM | SS | MS
    time_between_attacks_ms : 30 * 60 * 1000,
    attack_timeout_ms       :           250,
    village_swap_timeout_ms :      60 * 1000,
    page_swap_timeout_ms    :       2 * 1000,
};

function debug_log(message, ...args) {
    if (CONFIG.debug === true) {
        console.log(`[Loot Assistant Fast] ${message}`, ...args);
    }
}

function change_village() {
    //$('.arrowRight').click();
    //$('.groupRight').click();
    location.reload();
}

function current_village() {
    const village = document.querySelector("#menu_row2");

    if (village == null) {
        return null;
    }

    const match = village.textContent.match(/\b\d{3}\|\d{3}\b/);
    return match == null ? null : match[0];
}

function current_page() {
    const farm_page = new URLSearchParams(location.search).get("Farm_page");
    if (farm_page != null) {
        const parsed_page = parseInt(farm_page, 10);
        return isNaN(parsed_page) ? 1 : parsed_page + 1;
    }

    const current_page = [...document.querySelectorAll(".paged-nav-item")]
        .map(e => parseInt(e.textContent.replace(/\D/g, ""), 10))
        .find(e => !isNaN(e));

    return current_page == null ? 1 : current_page;
}

function next_page() {
    const curr = current_page();
    const nav = document.querySelector("#plunder_list_nav");
    const pages = nav == null ? [] : [...nav.querySelectorAll(".paged-nav-item")];
    const next = pages.find(e => parseInt(e.textContent.replace(/\D/g, ""), 10) == curr + 1);

    if (next == null) {
        change_village();
        return null;
    }

    if (next.href == null || next.href == "") {
        next.click();
        return;
    }

    location.href = next.href;
    return curr + 1;
}

function lc_count() {
    const light = document.querySelector("#light");
    return light == null ? 0 : parseInt(light.textContent, 10);
}

function move_to_first_page() {
    const url = new URL(location.href);
    url.searchParams.set("Farm_page", "0");

    if (url.href == location.href) {
        return false;
    }

    location.href = url.href;
    return true;
}

function plunder_list() {
    const list = document.querySelector("#plunder_list");
    if (list == null) return [];

    return [...list.querySelectorAll("tr")]
            .filter(e => e.id.startsWith("village"))
            .map(e => {
                const columns = e.querySelectorAll("td");
                const village_link = columns[3] == null ? null : columns[3].querySelector("a");
                const plunder_img = columns[2] == null ? null : columns[2].querySelector("img");
                const send_a = columns[8] == null ? null : columns[8].querySelector("a");
                const send_b = columns[9] == null ? null : columns[9].querySelector("a");

                return {
                    id: e.id,
                    village: village_link == null ? "" : (village_link.textContent.match(/\(([^)]+)\)/) || ["", ""])[1],
                    is_attacking: columns[3] != null && columns[3].querySelector("img") != null,
                    last_plunder_full: plunder_img != null && (plunder_img.getAttribute("data-title") || "").startsWith("Full"),
                    distance: columns[7] == null ? NaN : parseFloat(columns[7].textContent),
                    send_a: send_a == null ? null : () => send_a.click(),
                    send_b: send_b == null ? null : () => send_b.click(),
                };
            })
            .filter(e => e.send_a != null);
}

function attack_url() {
    return new URL("/attack", CONFIG.backend_url);
}

function current_village_url() {
    return new URL("/state/current-village", CONFIG.backend_url);
}

function backend_request({method, url, body}) {
    return new Promise((resolve, reject) => {
        GM_xmlhttpRequest({
            method,
            url,
            responseType: "text",
            headers: body == null ? {} : {"Content-Type": "application/json"},
            data: body == null ? undefined : JSON.stringify(body),
            onload: resolve,
            onerror: reject,
            ontimeout: reject,
        });
    });
}

async function register_attack(source_village, target) {
    const response = await backend_request({
        method: "POST",
        url: attack_url().toString(),
        body: {
            source: source_village,
            target: target.village,
        },
    });

    if (response.status < 200 || response.status >= 300) {
        throw new Error("POST /attack failed with status " + response.status);
    }
}


async function last_attack_elapsed_ms(source_village, target) {
    const url = attack_url();
    url.searchParams.set("source", source_village);
    url.searchParams.set("target", target.village);

    const response = await backend_request({
        method: "GET",
        url: url.toString(),
    });

    if (response.status == 404) {
        return null;
    }

    if (response.status < 200 || response.status >= 300) {
        throw new Error("GET /attack failed with status " + response.status);
    }

    const elapsed_ms = parseInt(response.responseText, 10);

    if (isNaN(elapsed_ms)) {
        throw new Error("GET /attack returned invalid elapsed time: " + response.responseText);
    }

    return elapsed_ms;
}

async function can_attack(target) {
    const elapsed_ms = await last_attack_elapsed_ms(target);

    if (elapsed_ms == null) {
        return true;
    }

    return elapsed_ms > CONFIG.time_between_attacks_ms;
}

async function set_current_village(village) {
    const update_url = current_village_url();
    update_url.searchParams.set("village", village);
    const update_response = await backend_request({
        method: "POST",
        url: update_url.toString(),
    });

    if (update_response.status < 200 || update_response.status >= 300) {
        throw new Error("POST /state/current-village failed with status " + update_response.status);
    }

    return update_response;
}

async function main(params) {
    const source_village = current_village();

    debug_log("Started", {
        url: location.href,
        source_village,
        light_cavalry: lc_count(),
    });

    if (!source_village) {
        throw new Error("Could not read current village coordinate from #menu_row2.");
    }

    // Skip ignored villages
    if (source_village && CONFIG.ignored_villages.has(source_village)) {
        debug_log("Skipping ignored village", source_village);
        await new Promise(resolve => setTimeout(resolve, CONFIG.village_swap_timeout_ms));
        change_village();
        return;
    }

    const page = current_page();

    if (page != 1) {
        const url = current_village_url().toString();
        const response = await backend_request({method: "GET", url});

        if (response.status < 200 || response.status >= 300) {
            throw new Error("GET /state/current-village failed with status " + response.status);
        }

        if ((response.responseText ?? "").trim() != source_village) {
            await set_current_village(source_village);
            await new Promise(resolve => setTimeout(resolve, CONFIG.page_swap_timeout_ms/2));
            move_to_first_page();
            return;
        }
    }
    await set_current_village(source_village);

    const pl = plunder_list();
    debug_log("Scanning", {
        source_village,
        page,
        light_cavalry: lc_count(),
        report_count: pl.length,
    });

    const timings_url = new URL("/attack/timings", CONFIG.backend_url);
    timings_url.searchParams.set("source", source_village);
    for (const target of pl) {
        timings_url.searchParams.append("targets", target.village);
    }

    const timings_response = await backend_request({
        method: "GET",
        url: timings_url.toString(),
    });

    if (timings_response.status < 200 || timings_response.status >= 300) {
        throw new Error("GET /attack/timings failed with status " + timings_response.status);
    }

    const timings = JSON.parse(timings_response.responseText);
    let light_cavalry_remaining = lc_count();
    let sent = 0;

    for (const target of pl) {
        if (light_cavalry_remaining <= 0) break;
        const elapsed_ms = timings[target.village];
        if (elapsed_ms != null && elapsed_ms <= CONFIG.time_between_attacks_ms) {
            continue;
        }

        await new Promise(resolve => setTimeout(resolve, CONFIG.attack_timeout_ms));
        await register_attack(source_village, target);
        debug_log("Sending template A to", target.village);
        target.send_a();
        sent++;
        // Template A currently sends one light cavalry. Reserve it immediately,
        // since the page's available-unit count may update asynchronously.
        light_cavalry_remaining--;
    }

    debug_log("Scan complete", {
        sent,
        light_cavalry_remaining,
    });

    if (light_cavalry_remaining <= 0 || lc_count() <= 0) {
        await new Promise(resolve => setTimeout(resolve, CONFIG.village_swap_timeout_ms));
        change_village();
    } else {
        await new Promise(resolve => setTimeout(resolve, CONFIG.page_swap_timeout_ms));
        next_page();
    }
}

debug_log("Script loaded", location.href);
main().catch(error => {
    if (CONFIG.debug === true) {
        console.error("[Loot Assistant Fast] Stopped with an error:", error);
    }
});
