package dev.harbor.app;

import android.app.Activity;
import android.os.Bundle;

/** Closes at once: Hub never shows a captcha (a person solves it in Discord itself). Only here because the installed
 *  app's manifest names it. */
public class DiscordCaptcha extends Activity {
    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        finish();
    }
}
