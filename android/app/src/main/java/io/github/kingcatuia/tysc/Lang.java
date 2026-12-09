package io.github.kingcatuia.tysc;

import android.content.Context;
import android.content.res.Configuration;
import android.content.res.Resources;
import java.util.Locale;

/** In-app language (Vietnamese / English), applied on top of the language of the phone. */
final class Lang {
    private Lang() {}

    /** Language used until the user chooses one: Vietnamese on a Vietnamese phone, English otherwise. */
    static String deviceDefault() {
        try {
            String l = Resources.getSystem().getConfiguration().getLocales().get(0).getLanguage();
            return "vi".equals(l) ? "vi" : "en";
        } catch (Throwable e) {
            return "en";
        }
    }

    /** Use in attachBaseContext() of every Activity and Service so that the strings follow the in-app language. */
    static Context wrap(Context base) {
        String lang = new Prefs(base).lang();
        Locale locale = new Locale(lang);
        Locale.setDefault(locale);
        Configuration cfg = new Configuration(base.getResources().getConfiguration());
        cfg.setLocale(locale);
        return base.createConfigurationContext(cfg);
    }
}
