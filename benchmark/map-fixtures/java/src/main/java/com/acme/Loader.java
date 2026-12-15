package com.acme;

public class Loader {
    public Object load() throws Exception {
        return Class.forName("com.acme.ReportPlugin").getDeclaredConstructor().newInstance();
    }
}
