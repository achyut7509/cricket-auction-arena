import { defaultScoringConfigurations, validateScoringConfiguration } from "@/lib/fantasy-scoring";

const FORMATS = ["T20", "ODI", "Test", "T10"];

function rowsOf(page) {
    return page.items || page;
}

async function seedMissingFormats(db) {
    const configPage = await db.entities.ScoringConfiguration.filter({}, { limit: 500 });
    const existing = rowsOf(configPage);
    const platformConfigPage = await db.entities.PlatformConfig.filter({ config_key: "defaults" }, { limit: 1 });
    const platformConfig = rowsOf(platformConfigPage)[0] || {};
    const defaults = defaultScoringConfigurations(platformConfig.fantasy_rules);

    for (const format of FORMATS) {
        const formatRows = existing.filter((row) => row.format === format);
        if (formatRows.some((row) => row.is_active)) continue;
        if (formatRows.length) continue;

        const config = defaults.find((row) => row.format === format);
        try {
            const created = await db.entities.ScoringConfiguration.create({
                ...config,
                is_active: true,
                created_by: "system",
                created_at: new Date().toISOString(),
            });
            existing.push(created);
        } catch (error) {
            const message = String(error?.message || "");
            if (!message.includes("entity_scoring_configuration_version_unique_idx")) throw error;
        }
    }

    return rowsOf(await db.entities.ScoringConfiguration.filter({}, { limit: 500 }));
}

export async function listScoringConfigurations(db) {
    const configs = await seedMissingFormats(db);
    return configs.sort((a, b) =>
        FORMATS.indexOf(a.format) - FORMATS.indexOf(b.format) || b.version - a.version,
    );
}

export async function getActiveScoringConfiguration(db, format) {
    const configs = await listScoringConfigurations(db);
    const active = configs
        .filter((config) => config.format === format && config.is_active)
        .sort((a, b) => b.version - a.version)[0];
    if (active) return active;
    throw new Error(`No active scoring configuration is available for ${format}.`);
}

export async function saveScoringConfiguration(db, format, config, userId) {
    if (!FORMATS.includes(format)) return { ok: false, error: "Unsupported scoring format." };
    const errors = validateScoringConfiguration({ ...config, format });
    if (errors.length) return { ok: false, error: errors.join(" ") };

    const configs = await listScoringConfigurations(db);
    const formatConfigs = configs.filter((row) => row.format === format);
    const version = Math.max(0, ...formatConfigs.map((row) => Number(row.version) || 0)) + 1;
    const created = await db.entities.ScoringConfiguration.create({
        ...config,
        format,
        configuration_name: String(config.configuration_name || `${format} fantasy scoring`).slice(0, 100),
        version,
        scoring_version: version,
        is_active: true,
        created_by: userId,
        created_at: new Date().toISOString(),
    });

    for (const row of formatConfigs.filter((item) => item.is_active)) {
        await db.entities.ScoringConfiguration.update(row.id, { is_active: false });
    }
    return { ok: true, configuration: created };
}
