package com.acme;

public class Repo {
    private int legacy;

    public void run() {
        heavy();
    }

    private void cleanup() {
        System.out.println("x");
    }

    public void heavy() {
        int tmp = 1;
        run();
    }
}
